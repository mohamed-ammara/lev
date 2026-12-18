"""Offline tests for the optional Python measurement script."""
import io
import json
import os
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from benchmarks import measure


class MeasurementTests(unittest.TestCase):
    def test_missing_invalid_or_partial_records_suppress_all_totals(self):
        good = dict(input_tokens=19, cached_input_tokens=2, output_tokens=3)
        record = json.dumps(good).encode()
        cases = [[], [b'{"input_tokens":'], [b'{"input_tokens":19}']]
        for change in (dict(input_tokens=True), dict(cached_input_tokens=20),
                       dict(output_tokens=-1), dict(input_tokens=2**53)):
            cases.append([json.dumps(good | change).encode()])
        for invalid in cases:
            report = measure.metering([record, *invalid], 2)
            self.assertFalse(report["meteringComplete"])
            for key in good:
                self.assertIsNone(report[key])
        complete = measure.metering([record, record], 2)
        self.assertTrue(complete["meteringComplete"])
        self.assertEqual(complete["input_tokens"], 38)

    @patch.dict(os.environ, LUNA_MAX_WORKERS="10")
    def test_shared_planner_and_compact_unicode(self):
        row = dict(text="\u4e2d" * 30000, question="?", expected="yes")
        workload = measure.plan(json.dumps([row] * 50).encode())
        self.assertEqual(workload["batches"], 50)
        self.assertLess(len(workload["frame"].encode()), 8 * 1024**2)
        for rows in ([row | dict(expected="impossible")], [row] * 100):
            with self.assertRaises(ValueError):
                measure.plan(json.dumps(rows).encode())

    def test_access_denied_and_exiting_process(self):
        root = Mock()
        root.children.side_effect = measure.psutil.NoSuchProcess(42)
        root.memory_full_info.side_effect = measure.psutil.AccessDenied(42)
        self.assertEqual(measure.sample(root), (0, 0, 0, False))

    @patch.object(measure.time, "sleep")
    @patch.object(measure, "sample", return_value=(1, 2, 3, True))
    def test_instant_response_still_has_a_sample(self, sample, sleep):
        replies = [
            {"id": 0, "result": {}},
            {"id": 2, "result": {"tools": [
                {"name": "batch_judge", "description": "Worker limit: 10."}]}},
            {"id": 1, "result": {"structuredContent": {"labels": ["yes"]}}},
        ]
        output = b"".join(json.dumps(r).encode() + b"\n" for r in replies)
        server = SimpleNamespace(pid=os.getpid(), stdin=io.BytesIO(), stdout=io.BytesIO(output))
        workload = dict(expected=["yes"], frame='{"id":1}')
        result = measure.measure(server, workload, 0.05)
        self.assertGreaterEqual(result["samples"], 1)
        self.assertEqual(result["correct"], 1)
        self.assertTrue(result["sampling_complete"])
