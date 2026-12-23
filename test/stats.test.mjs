import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isolated, mockDesktop, handshake, cwd } from "./helpers.mjs";

test("history persists across processes, filters projects and flags incomplete usage", t => {
  const env = isolated(t);
  mockDesktop(env.HOME);
  const file = join(env.HOME, ".lev", "usage.jsonl");
  const request = text => {
    const input = handshake + JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "judge", arguments: { question: "private question", text } } }) + "\n";
    const r = spawnSync(process.execPath, ["--import", "./test/mock-codex.mjs", "src/lev.mjs"],
      { cwd, env, input, encoding: "utf8", timeout: 10000 });
    assert.equal(r.status, 0, r.stderr);
  };
  const report = (...args) => JSON.parse(spawnSync(process.execPath, ["src/cli.mjs", "stats", ...args],
    { cwd, env, encoding: "utf8" }).stdout);
  env.FAKE_CODEX = "ok";
  request("private text");
  assert.equal(existsSync(file), false);
  assert.equal(report().totals.calls, 0);
  Object.assign(env, { LUNA_STATS: "1", LUNA_PROJECT: "movies", LUNA_METER: "0" });
  request("private text");
  const first = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual([first.source,first.method,first.tier], ["mcp","judge","default"]);
  assert.ok(Number.isSafeInteger(first.started));
  assert.equal(report().totals.input_tokens, 19);
  assert.equal(report().projects.movies.output_tokens, 3);
  assert.equal(report().complete, true);
  env.LUNA_PROJECT = "other";
  env.FAKE_CODEX = "no-meter";
  request("another");
  request("bad");
  assert.equal(report("all").totals.failed_calls, 1);
  assert.equal(report("all").totals.unmetered_batches, 2);
  assert.equal(report("all").complete, false);
  assert.equal(report("all", "movies").totals.calls, 1);
  env.LUNA_PROJECT = "rejected";
  env.FAKE_CODEX = "ok";
  request("bad");
  const rejected = report("all", "rejected");
  assert.equal(rejected.totals.failed_attempts, 1);
  assert.equal(rejected.totals.completed_items, 0);
  assert.equal(rejected.totals.input_tokens, 19);
  assert.equal(rejected.totals.output_tokens, 3);
  assert.equal(rejected.totals.unmetered_batches, 0);
  assert.equal(rejected.complete, false);
  assert.doesNotMatch(readFileSync(file, "utf8"), /private|another|yes/);
  appendFileSync(file, "broken\n");
  assert.equal(report().invalid_records, 1);
  const huge = JSON.parse(readFileSync(file, "utf8").split("\n")[0]);
  huge.input_tokens = Number.MAX_SAFE_INTEGER;
  appendFileSync(file, JSON.stringify(huge) + "\n");
  const totals = report("all", "movies");
  assert.equal(totals.invalid_records, 2);
  assert.equal(totals.totals.input_tokens, 19);
  assert.equal(totals.totals.calls, 1);
  assert.equal(totals.complete, false);
});
