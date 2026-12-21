"""Exercise real stderr pipes without using a Codex account."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest


class PipeTests(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        fake = Path(home.name) / ("app/resources/codex.exe" if os.name == "nt" else "codex")
        fake.parent.mkdir(parents=True, exist_ok=True)
        fake.touch(mode=0o755)
        self.env = dict(os.environ, USERPROFILE=home.name, HOME=home.name, CODEX_HOME="",
                        NODE_OPTIONS="", LUNA_SERVICE_TIER="standard", FAKE_CODEX="ok",
                        LUNA_REQUIRE_CLEAN_PROFILE="0")
        self.env.pop("LUNA_METER", None)
        self.env.pop("LUNA_CACHE_DIR", None)
        self.env.pop("LUNA_STATS", None)

    def exercise(self, workers, calls, count):
        env = dict(self.env, LUNA_MAX_WORKERS=str(workers))
        with subprocess.Popen(
            ["node", "--import", "./test/mock-codex.mjs", "src/lev.mjs"],
            env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        ) as server:
            def send(**message):
                server.stdin.write(json.dumps(dict(jsonrpc="2.0", **message)).encode() + b"\n")
                server.stdin.flush()

            # Even shutdown must finish without any client reads from stderr.
            watchdog = threading.Timer(60, server.kill)
            watchdog.start()
            try:
                send(id=0, method="initialize", params=dict(protocolVersion="2025-11-25",
                     capabilities={}, clientInfo=dict(name="test", version="1")))
                self.assertEqual(json.loads(server.stdout.readline())["id"], 0)
                send(method="notifications/initialized")
                item = dict(question="OK?", text="ok")
                for i in range(1, calls + 1):
                    send(id=i, method="tools/call", params=dict(name="batch_judge",
                         arguments=dict(items=[item] * count)))
                    reply = json.loads(server.stdout.readline())
                    self.assertEqual(reply["id"], i)
                    self.assertEqual(reply["result"]["structuredContent"]["labels"], ["yes"] * count)
                server.stdin.close()
                self.assertEqual(server.wait(timeout=10), 0)
            finally:
                watchdog.cancel()
                watchdog.join()
                if server.poll() is None:
                    server.kill()

    def test_sequential_replies_with_unread_stderr(self):
        self.exercise(workers=1, calls=200, count=1)

    @unittest.skipUnless(os.name == "nt", "Windows pipe capacity regression")
    def test_unread_stderr_with_fifty_workers(self):
        self.exercise(workers=50, calls=1, count=10000)

    def test_meter_accounts_for_records_discarded_under_pressure(self):
        script = """
          import { logRecord, finishMeter } from "./src/meter.mjs";
          for (let i = 0; i < 20000; i++) logRecord({ input_tokens: i, pad: "x".repeat(256) });
          finishMeter();
        """
        result = subprocess.run(["node", "--input-type=module", "-e", script],
                                env=self.env, capture_output=True, check=True, timeout=15)
        events = [json.loads(line) for line in result.stderr.splitlines()]
        sent = sum("input_tokens" in event for event in events)
        discarded = sum(event.get("meter_dropped", 0) for event in events)
        self.assertGreater(sent, 0)
        self.assertGreater(discarded, 0)
        self.assertEqual(sent + discarded, 20000)


if __name__ == "__main__":
    unittest.main()
