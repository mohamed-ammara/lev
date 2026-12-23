import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { isolated, handshake, mockDesktop, cwd } from "./helpers.mjs";
import { limitWorkers, validateBudget } from "../src/budget.mjs";
import { runJobs } from "../src/work-queue.mjs";

const item = { question: "Relevant?", text: "ok", choices: ["yes", "no"] };
test("token thresholds stop additional turns and a later call stays usable", t => {
  const env = isolated(t);
  mockDesktop(env.HOME);
  env.FAKE_CODEX = "ok";
  const commands = [{ id: 1, method: "tools/list" },
    { id: 2, method: "tools/call", params: { name: "batch_judge",
      arguments: { budget: { max_tokens: 22 }, items: Array(26).fill(item) } } },
    { id: 3, method: "tools/call", params: { name: "judge", arguments: item } }];
  const r = spawnSync(process.execPath, ["--import", "./test/mock-codex.mjs", "src/lev.mjs"],
    { cwd, env, timeout: 12000, encoding: "utf8",
      input: handshake + commands.map(c => JSON.stringify({ jsonrpc: "2.0", ...c }) + "\n").join("") });
  assert.equal(r.status, 0, r.stderr);
  const [, list, limited, next] = r.stdout.trim().split("\n").map(JSON.parse);
  assert.ok(list.result.tools.every(tool => tool.inputSchema.properties.budget));
  assert.match(limited.result.content[0].text, /Token budget reached/);
  assert.equal(next.result.structuredContent.label, "yes");
  assert.equal(r.stderr.match(/"input_tokens":/g).length, 2);
});

test("worker cap, missing telemetry, deadlines and invalid options", async () => {
  for (const value of [null, {}, { tokens: 1 }, { max_workers: 51 }, { max_tokens: 0 },
    { max_duration_seconds: 1.2 }]) assert.throws(() => validateBudget(value));
  let calls = 0, peak = 0, active = 0;
  const worker = { async run() {
    calls++;
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 10));
    active--;
    return '["yes"]';
  } };
  const run = budget => runJobs([[item], [item]], [worker, worker], { config: { budget } });
  await run({ max_workers: 1 });
  assert.equal(peak, 1);
  await assert.rejects(run({ max_tokens: 1 }), /without token usage/);
  assert.equal(calls, 3);
  let closed = false;
  const stalled = { close() { closed = true; }, run(items, meter, config, signal) {
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(Error("stopped"))));
  } };
  await assert.rejects(runJobs([[item]], [stalled], {
    config: { budget: { max_duration_seconds: 1 } },
  }), /Duration budget reached/);
  assert.equal(closed, true);
});

test("a deadline preserves a finished answer and the client's cancellation reason", async () => {
  let closed = 0;
  const client = new AbortController();
  const cancelled = new Error("client cancelled");
  const worker = {
    close() { closed++; },
    run(items, meter, config, signal) {
      return new Promise((resolve, reject) => signal.addEventListener("abort", () => {
        if (config.cancel) {
          client.abort(cancelled);
          reject(Error("worker stopped"));
        } else {
          meter({ inputTokens: 19, outputTokens: 3 });
          resolve('["yes"]');
        }
      }));
    },
  };
  const [first, second] = limitWorkers([worker, worker], { max_duration_seconds: 1 });
  await Promise.all([
    assert.doesNotReject(async () => {
      assert.equal(await first.run([item], undefined, {}), '["yes"]');
    }),
    assert.rejects(second.run([item], undefined, { cancel: true }, client.signal),
      error => error === cancelled),
  ]);
  assert.equal(closed, 2);
  first.close();
  assert.equal(closed, 3);
});

test("a final over-budget turn is returned and cached input is counted only once", async () => {
  const worker = { async run(items, meter) {
    meter({ inputTokens: 19, cachedInputTokens: 18, outputTokens: 3 });
    return '["yes"]';
  } };
  const labels = await runJobs([[item], [item]], [worker], {
    config: { budget: { max_tokens: 23 } },
  });
  assert.deepEqual(labels, ["yes", "yes"]);
});

test("max_workers caps batch planning instead of over-splitting for idle workers", t => {
  const env = isolated(t);
  mockDesktop(env.HOME);
  env.FAKE_CODEX = "ok";
  env.LUNA_MAX_WORKERS = "10";
  const commands = [{
    id: 1,
    method: "tools/call",
    params: {
      name: "batch_judge",
      arguments: { budget: { max_workers: 2 }, items: Array(100).fill(item) },
    },
  }];
  const r = spawnSync(process.execPath, ["--import", "./test/mock-codex.mjs", "src/lev.mjs"],
    { cwd, env, timeout: 12000, encoding: "utf8",
      input: handshake + commands.map(c => JSON.stringify({ jsonrpc: "2.0", ...c }) + "\n").join("") });
  assert.equal(r.status, 0, r.stderr);
  assert.equal((r.stderr.match(/"input_tokens":/g) || []).length, 2);
});
