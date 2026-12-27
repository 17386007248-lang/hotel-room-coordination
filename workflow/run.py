"""Generate a read-only shift card from the hotel project's exported state."""
import argparse
import json
import os
import subprocess
from datetime import datetime
from importlib.metadata import version
from pathlib import Path
from typing import TypedDict

os.environ.update(CREWAI_DISABLE_TELEMETRY="true", OTEL_SDK_DISABLED="true",
                  LITELLM_LOCAL_MODEL_COST_MAP="True", CREWAI_TRACING_ENABLED="false",
                  LANGSMITH_TRACING="false")
import litellm
from crewai import Agent, BaseLLM, Crew, Task
from langchain.tools import tool
from langgraph.graph import StateGraph, START, END
from llama_index.core import Settings, Document
from llama_index.core.indices.keyword_table import SimpleKeywordTableIndex
from llama_index.core.retrievers import KeywordTableSimpleRetriever

HERE = Path(__file__).resolve().parent
MODEL = "mlx-community/Qwen2.5-1.5B-Instruct-4bit"


class Shift(TypedDict, total=False):
    source: str
    facts: dict
    policies: list
    references: list
    suggestions: list
    calls: list
    output: dict


@tool
def read_handover(source: str) -> dict:
    """Read and validate a hotel export, stripping personal information in Node."""
    cmd = ["node", str(HERE / "snapshot.mjs")]
    if source:
        cmd.append(str(Path(source).resolve()))
    return json.loads(subprocess.check_output(cmd, timeout=10))


def retrieve(state):
    Settings.llm = None  # Deterministic keyword matching, no external API.
    tags = {"交班": "handover", "清扫": "cleaning", "退房": "checkout",
            "维修": "repair", "复核": "inspection"}
    docs = [Document(text=" ".join(tags[t] for t in tags if t in p["tags"]),
                     metadata={"id": p["id"]}) for p in state["policies"]]
    index = SimpleKeywordTableIndex.from_documents(docs, llm=None)
    search = KeywordTableSimpleRetriever(index, llm=None)
    keys = ["交班"]
    facts = state["facts"]
    for label, key in [("今日应退","退房"),("逾期未退","退房"),("待清扫","清扫"),("清扫中","清扫"),
                       ("维修中","维修"),("待复核","复核")]:
        if facts[label]:
            keys.append(key)
    ids = {hit.metadata["id"] for k in set(keys) for hit in search.retrieve(tags[k])}
    if "P07" not in ids:
        raise ValueError("未检索到交接制度")
    return {"references": [p for p in state["policies"] if p["id"] in ids]}


class LocalModel(BaseLLM):
    def __init__(self):
        super().__init__(model=MODEL, temperature=0)
        self.calls = []

    def call(self, messages, **kwargs):
        if isinstance(messages, str):
            messages = [{"role": "user", "content": messages}]
        response = litellm.completion(
            model="openai/" + MODEL, api_base="http://127.0.0.1:8768/v1",
            api_key="local", messages=messages, temperature=0,
            max_tokens=200, timeout=60, num_retries=0)
        msg = response.choices[0].message.content
        if not msg or not msg.strip():
            raise ValueError("模型未返回建议")
        self.calls.append({"model": response.model, "tokens": response.usage.total_tokens,
                           "response": msg})
        return msg

    def supports_function_calling(self):
        return False


def review(state):
    llm = LocalModel()
    def member(role, goal):
        return Agent(role=role, goal=goal, backstory="栖云酒店值班人员。仅给中文建议，不能修改房态。",
                     llm=llm, allow_delegation=False, max_iter=2, max_retry_limit=0)
    desk = member("前台", "核实离店和到店优先事项")
    manager = member("主管", "复核前台意见，确保清扫、复核和维修限制得到遵守")
    rules = "\n".join(p["id"] + p["text"] for p in state["references"])
    context = summary(state["facts"]) + "\n" + rules
    draft = Task(agent=desk, description="根据以下资料提出交班建议。\n"+context,
                 expected_output="一句中文建议，不复述房号和数量。")
    check = Task(agent=manager, context=[draft],
                 description="按制度修正前台建议，只说明待办步骤，不得宣称已执行。\n"+context,
                 expected_output="一句简短中文提示，按“前台先确认退房，客房再清扫，主管最后复核”的顺序写一句话。不写房号。")
    result = Crew(agents=[desk, manager], tasks=[draft, check], memory=False).kickoff()
    suggestions = [item.raw.strip() for item in result.tasks_output]
    if len(suggestions) != 2 or not all(suggestions) or len(llm.calls) < 2:
        raise ValueError("缺少前台或主管结果")
    return {"calls": llm.calls, "suggestions": suggestions}


def summary(facts):
    return "\n".join(f"{k}  {'、'.join(v) or '无'}" for k, v in facts.items() if isinstance(v, list))


def render(state):
    facts = state["facts"]
    inputs = dict(facts=facts["date"]+"\n"+summary(facts), advice=state["suggestions"][-1],
                  sources="、".join(p["id"] for p in state["references"]),
                  urgent="优先核实逾期未退" if facts["逾期未退"] else
                         "优先处理到店前清扫" if facts["到店前优先清扫"] else "常规交接")
    if os.environ.get("DIFY_WORKFLOW_KEY"):
        import httpx
        url = os.getenv("DIFY_BASE_URL", "https://api.dify.ai/v1").rstrip("/")
        from urllib.parse import urlsplit
        endpoint = urlsplit(url)
        if endpoint.scheme != "https" and not (endpoint.scheme == "http" and endpoint.hostname in ("127.0.0.1", "localhost", "::1")):
            raise ValueError("Dify 地址仅允许 HTTPS 或本机 HTTP")
        response = httpx.post(url + "/workflows/run", timeout=50,
            headers={"Authorization": "Bearer " + os.environ["DIFY_WORKFLOW_KEY"]},
            json={"inputs": inputs, "response_mode": "blocking", "user": "hotel-demo"})
        response.raise_for_status()
        data = response.json()["data"]
        card = (data.get("outputs") or {}).get("card")
        if (data.get("status") != "succeeded" or not isinstance(card, str)
                or not all(value in card for value in inputs.values())):
            raise ValueError("Dify 服务未生成交班卡")
        return {"output": {"engine":"Dify API", "card":card}}
    runner = HERE.parent / ".venv/dify/bin/python"
    data = subprocess.check_output([runner, HERE / "dify_runner.py"],
                                   input=json.dumps(inputs), text=True, timeout=45)
    output = json.loads(data)
    if output["nodes"] != ["1001", "1002", "1003"] or inputs["advice"] not in output["card"]:
        raise ValueError("交班卡生成不完整")
    return {"output": output}


def run(source=""):
    graph = StateGraph(Shift)
    graph.add_sequence([("snapshot", lambda s: read_handover.invoke({"source": s["source"]})),
                        ("retrieve", retrieve), ("review", review), ("render", render)])
    graph.add_edge(START, "snapshot")
    graph.add_edge("render", END)
    steps = list(graph.compile().stream({"source": source}, stream_mode="updates"))
    data = {k:v for step in steps for part in step.values() for k,v in part.items()}
    data["references"] = [p["id"] for p in data["references"]]
    del data["policies"]
    return dict(time=datetime.now().astimezone().isoformat(), steps=[next(iter(s)) for s in steps],
                versions={n:version(n) for n in ["langchain","langgraph","llama-index-core","crewai","litellm"]},
                **data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("export", nargs="?", default="")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    result = run(args.export)
    print(result["output"]["card"])
    if args.report:
        args.report.write_text(json.dumps(result, ensure_ascii=False, indent=2)+"\n")
