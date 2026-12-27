# 栖云酒店交班助手

从酒店演示页导出 JSON 或使用内置模拟数据，生成前台与主管共同核对的交班卡。仅供课程演示，所有实际房态变化仍由人在原页面确认。

## 三次真实模型运行

2026 年 12 月 26 日在本机运行 Qwen2.5 1.5B，每次由两个岗位分别调用同一个模型，共六次请求。点开记录可核对程序事实、制度编号、模型原文、Token 和 Dify 工作流节点。

| 场景 | 核对结果 |
|---|---|
| [初始房态](verified.json) | 101、205 今日应退，102 有到店安排，优先清扫 |
| [网页办理 101 退房后导出](after-checkout.json) | 今日应退只剩 205，101 已加入待清扫，102 仍优先 |
| [前一天导出的记录隔日读取](overnight.json) | 205 逾期未退，202 今日应退，101 仍待清扫，优先核实逾期 |

具体房号由程序计算，模型负责建议措辞。小模型的建议比较通用，不能据此认定房间已经放行。测试数据均为模拟数据。

## 六个框架如何协作

1. **LangChain** 的只读工具调用 [snapshot.mjs](snapshot.mjs)，复用网页的房态校验与交班规则。仅保留日期、版本号和各状态房号，不传递姓名、备注和对话。
2. **LangGraph** 用 StateGraph 依次执行读取、检索、双岗位复核和制卡。任何一步失败都会停止，不会把失败记录当作完成的交班卡。
3. **LlamaIndex** 用关键词索引按实际待办检索项目制度。检索阶段关闭生成模型，日志中的 MockLLM 来自禁用默认模型，不负责生成建议。
4. **CrewAI** 运行两个顺序任务，前台草拟交班建议，主管收到原草稿和制度后复核。两个角色均无写入工具。
5. **LiteLLM** 将两个角色的请求发送到本机 MLX 服务，并记录模型回复及服务返回的 Token 用量。
6. **Dify** 的 [工作流 DSL](handover.yml) 接收房态、优先级、制度和复核意见，通过模板输出交班卡。实测采用 LangGenius 的 [Graphon](https://github.com/langgenius/graphon) 本地执行，节点为 1001、1002、1003。未发布到 Dify 云端。

[工作流主程序](run.py) · [本地 DSL 执行器](dify_runner.py) · [回归测试](test_shift.py)

## 在项目根目录运行

本机验证环境为 Apple Silicon、Python 3.12 和 Node.js 24，使用 uv。两个环境分开安装，避免 CrewAI 和 Graphon 依赖版本冲突。以下命令用于新克隆的仓库。

```sh
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r workflow/requirements.txt
uv venv --python 3.12 .venv/dify
uv pip install --python .venv/dify/bin/python -r workflow/dify.txt
.venv/bin/python workflow/test_shift.py -v
```

上面的四项测试不需要启动模型，检查跨日和隐私过滤、制度检索、Dify 制卡和模型失败处理。首次安装及模型下载需要网络。

在一个终端启动模型，保持运行。

```sh
uvx --python 3.12 --from mlx-lm==0.32.2 mlx_lm.server --model mlx-community/Qwen2.5-1.5B-Instruct-4bit --host 127.0.0.1 --port 8768
```

在另一个终端使用内置数据，或者从[普通演示页](https://17386007248-lang.github.io/hotel-room-coordination/)选择“导出业务与运行记录”，将下载文件路径传给第二条命令。

```sh
.venv/bin/python workflow/run.py --report /tmp/hotel-demo.json
.venv/bin/python workflow/run.py ~/Downloads/qiyun-hotel-2026-12-26.json --report /tmp/hotel-shift.json
```

第二条命令中的日期以实际文件名为准。系统按运行当天核对到期日。导出的原始 JSON 留在本机，请勿提交到仓库。网页使用静态托管，不能直接执行 Python。

网页接入步骤见[项目首页](../README.md)。命令行如要改用 Dify 服务，需先导入工作流并发布，再在运行环境配置 DIFY_WORKFLOW_KEY 和服务根地址 DIFY_BASE_URL（含 /v1）。启用后会把房态摘要、优先级、制度编号和建议发送到该服务。未配置密钥时使用本地引擎。外部 API 路径尚未联调。
