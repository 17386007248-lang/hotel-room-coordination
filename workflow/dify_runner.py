"""Run a Dify workflow DSL locally with LangGenius Graphon."""
from importlib.metadata import version
import json
import sys
from pathlib import Path
from graphon.dsl import loads
from graphon.engine_events import GraphRunSucceededEvent, NodeRunSucceededEvent

engine = loads(Path(__file__).with_name('handover.yml').read_text(),
               start_inputs=json.load(sys.stdin), workers=1)
nodes = []
for event in engine.run():
    if isinstance(event, NodeRunSucceededEvent):
        nodes.append(event.node_id)
    if isinstance(event, GraphRunSucceededEvent):
        print(json.dumps(dict(engine="graphon", version=version("graphon"), nodes=nodes, card=event.outputs['card']), ensure_ascii=False))
        break
else:
    raise RuntimeError(f'Dify workflow failed: {event}')
