import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { cwd, handshake, isolated, mockDesktop } from "./helpers.mjs";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function invoke(t, name, args, mode = "ok") {
  const env = isolated(t);
  mockDesktop(env.HOME);
  env.FAKE_CODEX = mode;
  if (mode === "lifecycle") env.TRACE = join(env.HOME, "workers");
  const messages = [
    { id: 1, method: "tools/list" },
    { id: 2, method: "tools/call", params: { name, arguments: args } },
  ];
  const r = spawnSync(process.execPath, ["--import", "./test/mock-codex.mjs", "src/lev.mjs"], {
    cwd, env, encoding: "utf8", timeout: 15000, maxBuffer: 4 * 1024 * 1024,
    input: handshake + messages.map(m => JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n").join(""),
  });
  assert.equal(r.status, 0, r.stderr);
  if (mode === "lifecycle") assert.equal(existsSync(env.TRACE), false, "worker started");
  const [, list, response] = r.stdout.trim().split("\n").map(JSON.parse);
  assert.ok(list.result.tools.some(tool => tool.name === name));
  assert.ok(response.result, r.stdout);
  if (!response.result.isError)
    assert.deepEqual(JSON.parse(response.result.content[0].text),
      Object.values(response.result.structuredContent)[0]);
  return { ...response.result, stderr: r.stderr };
}

export function rejectOversized(t, name, args) {
  const result = invoke(t, name, args, "lifecycle");
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Potential reply exceeds 2 MiB/);
  assert.equal(result.stderr, "");
}

// Run several calls in one server so a second resident pool, accidental
// cache hits and cache bypass leaking into a later call are all observable.
export function traceCalls(t, calls) {
  const env = isolated(t);
  mockDesktop(env.HOME);
  Object.assign(env, {
    FAKE_CODEX: "pool-trace", TRACE: join(env.HOME, "turns"),
    LUNA_MAX_WORKERS: "1", LUNA_CACHE_DIR: join(env.HOME, "cache"), LUNA_STATS: "1",
  });
  const input = handshake + calls.map(([name, args], index) => JSON.stringify({
    jsonrpc: "2.0", id: index + 1, method: "tools/call", params: { name, arguments: args },
  }) + "\n").join("");
  const r = spawnSync(process.execPath, ["--import", "./test/mock-codex.mjs", "src/lev.mjs"],
    { cwd, env, input, encoding: "utf8", timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  const lines = value => value.trim().split("\n").map(JSON.parse);
  const replies = lines(r.stdout).slice(1);
  assert.deepEqual(replies.map(r => r.id), calls.map((_, i) => i + 1));
  const turns = lines(readFileSync(env.TRACE, "utf8"));
  assert.equal(new Set(turns.map(turn => turn.pid)).size, 1);
  const stats = lines(readFileSync(join(env.HOME, ".lev", "usage.jsonl"), "utf8"));
  return { results: replies.map(r => r.result), sizes: turns.map(t => t.size), stats };
}
