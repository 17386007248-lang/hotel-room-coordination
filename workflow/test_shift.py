import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from run import HERE, read_handover, retrieve, render, LocalModel


class ShiftTests(unittest.TestCase):
    def test_export_rollover_and_privacy(self):
        js = """import {initialState,localDate,addDays} from './dist/core/domain.mjs';
        const state=initialState(addDays(localDate(),-1));
        state.bookings[0].guest='PRIVATE';
        state.rooms[5].note='PRIVATE';
        state.agentRuns.push({question:'PRIVATE'});
        console.log(JSON.stringify(state));"""
        raw = subprocess.check_output(["node","--input-type=module","-e",js],cwd=HERE.parent)
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory)/"export.json"
            source.write_bytes(raw)
            result = read_handover.invoke({"source": str(source)})
            self.assertEqual(source.read_bytes(), raw)
            self.assertNotIn("PRIVATE", json.dumps(result))
            self.assertEqual(result["facts"]["逾期未退"], ["101","205"])
            self.assertEqual(result["facts"]["今日应退"], ["202"])

    def test_retrieval(self):
        state = read_handover.invoke({"source":""})
        self.assertEqual([p["id"] for p in retrieve(state)["references"]],
                         ["P02","P03","P04","P07"])

    @patch.dict(os.environ, {"DIFY_WORKFLOW_KEY":""})
    def test_dify_card(self):
        state = read_handover.invoke({"source":""})
        state.update(retrieve(state), suggestions=["测试建议"])
        card = render(state)["output"]["card"]
        for item in ("优先处理到店前清扫","102","测试建议","P07","待人工确认"):
            self.assertIn(item,card)

    @patch("run.litellm.completion", side_effect=TimeoutError)
    def test_model_failure(self, _):
        model = LocalModel()
        with self.assertRaises(TimeoutError):
            model.call("测试")
        self.assertFalse(model.calls)


if __name__ == "__main__":
    unittest.main()
