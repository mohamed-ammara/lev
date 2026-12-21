import test from "node:test";
import assert from "node:assert/strict";
import { cli } from "./command-helper.mjs";
import { existsSync } from "node:fs";

function task(t) {
  const fixture = cli(t);
  const spec = fixture.write("task.json", JSON.stringify({ column: "text", question: "Ok?" }));
  const r = fixture.run("template", "create", "task", spec);
  assert.equal(r.status, 0, r.stderr);
  return fixture;
}

test("estimation mirrors the 4 MiB file flush even for tiny selected fields", t => {
  const { run, write, path } = task(t);
  const line = JSON.stringify({ text: "x", padding: "p".repeat(900000) }) + "\n";
  const input = write("wide.jsonl", line.repeat(15));
  const estimate = run("estimate", input, "--template", "task@1");
  assert.equal(estimate.status, 0, estimate.stderr);
  assert.equal(estimate.stderr, "");
  const actual = run("template", "run", "task@1", input, path("out.jsonl"));
  assert.equal(actual.status, 0, actual.stderr);
  const turns = actual.stderr.match(/"input_tokens":/g).length;
  assert.equal(turns, 3);
  assert.equal(JSON.parse(estimate.stdout).batches, turns);
});

test("estimation plans before cache hits and scans without writing history or cache", t => {
  const { env, run, write, path } = task(t);
  env.LUNA_CACHE_DIR = path("cache");
  env.LUNA_STATS = "1";
  const rows = Array.from({ length: 26 }, (_, i) => ({ text: String(i) }));
  const input = write("all.json", JSON.stringify(rows));
  const estimate = (...extra) => {
    const r = run("estimate", input, "--template", "task", ...extra);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
    return JSON.parse(r.stdout);
  };
  assert.equal(estimate().batches, 2);
  assert.equal(existsSync(env.LUNA_CACHE_DIR), false);
  assert.equal(existsSync(path(".lev/usage.jsonl")), false);
  const subset = write("subset.json", JSON.stringify([rows[0]]));
  const warm = run("template", "run", "task", subset, path("warm.json"));
  assert.equal(warm.status, 0, warm.stderr);
  const mixed = estimate();
  assert.equal(mixed.potential_cache_hits, 1);
  assert.equal(mixed.batches, 2);
  write("all.json", JSON.stringify([rows[0], rows[0]]));
  const hit = estimate("--sample", "2");
  assert.deepEqual([hit.potential_cache_hits, hit.sample_rows, hit.batches, hit.estimated_tokens],
    [2, 0, 0, 0]);
  env.LUNA_CACHE_DIR = process.platform === "win32" ? "\\cache" : "relative";
  const invalid = run("estimate", input, "--template", "task");
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /LUNA_CACHE_DIR/);
});

test("calibration counts only live items when misses from different groups collapse", t => {
  const { env, run, write, path } = task(t);
  env.LUNA_CACHE_DIR = path("cache");
  env.LUNA_MAX_WORKERS = "10";
  const input = write("repeat.json", JSON.stringify(Array(500).fill({ text: "same" })));
  const r = run("estimate", input, "--template", "task", "--sample", "10");
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.batches, 10);
  assert.equal(report.sample_rows, 10);
  assert.equal(report.sample_live_rows, 1);
  assert.equal(report.sample_tokens, 22);
  assert.equal(report.estimated_tokens, 220);
  assert.ok(report.estimated_seconds > 0);
});

test("partly metered samples cannot calibrate token or time estimates", t => {
  const { env, run, write } = task(t);
  env.FAKE_CODEX = "mixed-meter";
  env.LUNA_MAX_WORKERS = "2";
  const rows = Array.from({ length: 26 }, (_, i) => ({ text: i < 13 ? "unmetered" : "ok" }));
  const args = ["estimate", write("rows.json", JSON.stringify(rows)), "--template", "task"];
  const local = JSON.parse(run(...args).stdout);
  const r = run(...args, "--sample", "26");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr.match(/"input_tokens":/g)?.length, 1);
  const sampled = JSON.parse(r.stdout);
  assert.equal(sampled.sample_tokens, null);
  assert.equal(sampled.sample_live_rows, null);
  assert.equal(sampled.estimated_seconds, null);
  assert.equal(sampled.estimated_tokens, local.estimated_tokens);
});

test("unmetered calibration reports unknown usage and keeps the local token estimate", t => {
  const { env, run, write } = task(t);
  env.FAKE_CODEX = "no-meter";
  const args = ["estimate", write("a.csv", "text\nfirst"), "--template", "task"];
  const local = JSON.parse(run(...args).stdout);
  const sampled = JSON.parse(run(...args, "--sample", "1").stdout);
  assert.equal(sampled.sample_tokens, null);
  assert.equal(sampled.estimated_tokens, local.estimated_tokens);
});
test("estimate stays offline until calibration is requested", t => {
  const {write,run}=cli(t);
  const input = write("a.csv","text\nfirst\nsecond");
  const spec = write("q.json",JSON.stringify({column:"text",question:"Ok?"}));
  assert.equal(run("template","create","q",spec).status,0);
  const args = ["estimate",input,"--template","q"];
  const r = run(...args);
  assert.equal(r.status,0,r.stderr);
  assert.equal(r.stderr,"");
  assert.equal(JSON.parse(r.stdout).rows,2);
  const sampled = run(...args,"--sample","1");
  assert.equal(sampled.status,0,sampled.stderr);
  assert.equal(JSON.parse(sampled.stdout).estimated_tokens,44);
  assert.equal(run(...args,"--sample","0").status,1);
});
