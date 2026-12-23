import { cwd, handshake, mockDesktop, cleanEnv, hello } from "./helpers.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { frames, MAX_FRAME, checkOutput } from "../src/limits.mjs";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { adaptiveBulk, splitJobs } from "../src/work-queue.mjs";
import { validate, validateItems } from "../src/tools.mjs";
import { batchTimeout } from "../src/engine.mjs";
import { saveSettings } from "../src/config.mjs";
import { cacheKey } from "../src/result-cache.mjs";

const args = ["--import", "./test/mock-codex.mjs", "src/lev.mjs"];
const packet = (id, method, params) => ({ jsonrpc: "2.0", id, method, params });
const call = (id, text) =>
  packet(id, "tools/call", {
    name: "judge",
    arguments: { question: "Is there a deadline?", text },
  });
const lines = (messages) =>
  messages.map((m) => JSON.stringify(m) + "\n").join("");
function fixture(t, mode = "ok") {
  const root = mkdtempSync(join(tmpdir(), "lev-probe-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  mockDesktop(root);
  const env = {
    ...cleanEnv(),
    NODE_OPTIONS: "",
    USERPROFILE: root,
    HOME: root,
    CODEX_HOME: "",
    LUNA_SERVICE_TIER: "standard",
    FAKE_CODEX: mode,
    TRACE: join(root, "trace"),
  };
  function run(messages) {
    const r = spawnSync(process.execPath, args, {
      cwd,
      input: Buffer.isBuffer(messages)
        ? Buffer.concat([Buffer.from(handshake), messages])
        : handshake + lines(messages),
      env,
      encoding: "utf8",
      timeout: 12000,
    });
    assert.ifError(r.error);
    assert.equal(r.status, 0, r.stderr);
    return {
      out: r.stdout
        .trim()
        .split("\n")
        .slice(1)
        .map((l) => JSON.parse(l)),
      stderr: r.stderr,
    };
  }
  return { env, run, root };
}

for (const mode of process.platform === "win32" ? ["delay", "desktop-delay"] : ["delay"]) {
  test("all workers report the shared duration limit during " + mode, t => {
    const { env, run } = fixture(t, mode);
    env.LUNA_MAX_WORKERS = "4";
    const request = packet(1, "tools/call", {
      name: "batch_judge",
      arguments: {
        budget: { max_duration_seconds: 1 },
        items: Array.from({ length: 100 }, (_, i) => ({ question: "Relevant?", text: String(i) })),
      },
    });
    const { out, stderr } = run([request, call(2, "ok")]);
    assert.equal(out[0].result.content[0].text, "Duration budget reached");
    assert.equal(out[1].result.structuredContent.label, "yes");
    const failures = stderr.trim().split("\n").map(JSON.parse).filter(r => r.batch_failure);
    assert.deepEqual(failures.map(r => r.batch_failure), Array(4).fill("Duration budget reached"));
    assert.ok(failures.every(r => r.retry === false));
  });
}

test("Windows processes pending callbacks during a cold launch wave", {
  skip: process.platform !== "win32",
}, t => {
  const { env, run } = fixture(t, "launch-turns");
  env.LUNA_MAX_WORKERS = "4";
  const items = Array.from({ length: 100 }, (_, i) => ({ question: "?", text: String(i) }));
  const { out } = run([packet(1, "tools/call", { name: "batch_judge", arguments: { items } })]);
  assert.deepEqual(out[0].result.structuredContent.labels, Array(100).fill("yes"));
  const events = readFileSync(env.TRACE, "utf8").trim().split(" ");
  assert.equal(events.filter(event => event === "start").length, 4);
  assert.ok(events.indexOf("yield") > 0 && events.indexOf("yield") < events.lastIndexOf("start"));
});

test("batch_score returns integers and rejects invalid scales and texts", (t) => {
  const request = (id, scale, items = ["one", "two"]) =>
    packet(id, "tools/call", { name: "batch_score", arguments: { question: "Quality?", scale, items } });
  const { out } = fixture(t).run([
    request(1, [-2, 2]), request(2, [5, 5]), request(3, [10, 1]),
    request(4, [0, 100]), request(5, [0.5, 2]), request(6, [1, 3], [null]),
    request(7, [1, 10], []),
  ]);
  out.sort((a, b) => a.id - b.id);
  assert.equal(out.length, 7);
  assert.deepEqual(out[0].result.structuredContent, { scores: [-2, -2] });
  assert.equal(out[0].result.content[0].text, "[-2,-2]");
  for (const r of out.slice(1)) assert.equal(r.result.isError, true);
});

test("expanded pair text counts against the queue and is released on cancellation", (t) => {
  const { run } = fixture(t);
  const pairCall = (id) => packet(id, "tools/call", {
    name: "batch_dedupe", arguments: { items: Array(100).fill("x".repeat(790)) },
  });
  const cancel = (requestId) => packet(undefined, "notifications/cancelled", { requestId });
  const { out } = run([
    call(1, "hang"), pairCall(2), pairCall(3), pairCall(4),
    cancel(2), pairCall(5), cancel(3), cancel(5), cancel(1), call(6, "ok"),
  ]);
  assert.deepEqual(out.map(r => r.id), [4, 6]);
  assert.equal(out[0].error.code, -32000);
  assert.equal(out[1].result.structuredContent.label, "yes");
});

test("all new batch tools identify the invalid input without sending a turn", (t) => {
  const { run } = fixture(t);
  const { out, stderr } = run(["batch_score", "batch_rank", "batch_dedupe"].map((name, i) =>
    packet(i + 1, "tools/call", {
      name, arguments: { question: "?", items: ["ok", null], ...(i ? {} : { scale: [1, 2] }) },
    })));
  assert.equal(out.length, 3);
  for (const { result } of out) {
    assert.equal(result.isError, true);
    assert.equal(result.content[0].text, "Item 1: text must be a string");
  }
  assert.equal(stderr, "");
});

test("invalid requests and parameters return protocol errors without stack traces", (t) => {
  const { out } = fixture(t).run([
    null,
    [],
    packet(1, "initialize"),
    packet(2, "tools/call", { name: "other" }),
    packet(3, "unknown"),
  ]);
  assert.deepEqual(
    out.map((r) => r.error.code),
    [-32600, -32600, -32600, -32602, -32601],
  );
});

test("protocol negotiation, duplicate IDs and encoded budgets at admission", (t) => {
  const { env, run } = fixture(t);
  for (const protocolVersion of ["2025-11-25", "2024-11-05"]) {
    const input = lines([
      { ...hello, params: { ...hello.params, protocolVersion } },
    ]);
    const r = spawnSync(process.execPath, args, {
      cwd,
      env,
      input,
      encoding: "utf8",
    });
    assert.equal(JSON.parse(r.stdout).result.protocolVersion, "2025-11-25");
  }
  const { out } = run([
    call(1, "slow"),
    call(1, "duplicate"),
    packet("x".repeat(257), "ping"),
    call(2, "\0".repeat(32768)),
    packet(3, "ping"),
  ]);
  assert.deepEqual(
    out.map((r) => r.id),
    [null, null, 2, 3, 1],
  );
  assert.deepEqual(
    out.slice(0, 2).map((r) => r.error.code),
    [-32600, -32600],
  );
  assert.match(out[2].result.content[0].text, /^Input exceeds the encoded/);
});

test("a warm worker preserves choice order across single and repeated questions", (t) => {
  const { run } = fixture(t);
  const items = Array.from({ length: 20 }, (_, i) => ({
    question: "Which team?",
    text: "ticket " + i,
    choices: i % 2 ? ["support", "billing"] : ["billing", "support"],
  }));
  const { out } = run([
    call(1, "ok"),
    packet(2, "tools/call", { name: "batch_judge", arguments: { items } }),
    call(3, "ok"),
  ]);
  assert.equal(out[0].result.structuredContent.label, "yes");
  assert.deepEqual(
    out[1].result.structuredContent.labels,
    items.map((r) => r.choices[0]),
  );
  assert.equal(out[2].result.structuredContent.label, "yes");
});

test("one warm worker switches from direct to shared prompts and back", (t) => {
  const { env, run } = fixture(t, "prompt-trace");
  env.LUNA_MAX_WORKERS = "1";
  const items = ["first", "second"].map((text) => ({
    question: "Which team?",
    text,
    choices: ["support", "billing"],
  }));
  const { out } = run([
    call(1, "ok"),
    packet(2, "tools/call", { name: "batch_judge", arguments: { items } }),
    call(3, "ok"),
  ]);
  assert.deepEqual(out.map((r) => r.result.structuredContent), [
    { label: "yes" },
    { labels: ["support", "support"] },
    { label: "yes" },
  ]);
  const trace = readFileSync(env.TRACE, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const pid = trace[0][0];
  assert.deepEqual(trace, [[pid, false], [pid, true], [pid, false]]);
});

test("MCP restores interleaved tasks with reversed choice order", (t) => {
  const items = Array.from({ length: 120 }, (_, i) => ({
    question: "Which team?",
    text: "ticket " + i,
    choices: i % 3 ? ["support", "billing"] : ["billing", "support"],
  }));
  const { out } = fixture(t, "grouped-tickets").run([
    packet(1, "tools/call", { name: "batch_judge", arguments: { items } }),
    call(2, "ok"),
  ]);
  assert.deepEqual(
    out[0].result.structuredContent.labels,
    items.map((r) => r.choices[0]),
  );
  assert.equal(out[1].result.structuredContent.label, "yes");
});

test("clean profile mode rejects the whole call before worker discovery", (t) => {
  const { env, root, run } = fixture(t, "trace");
  env.LUNA_REQUIRE_CLEAN_PROFILE = "1";
  const home = join(root, ".codex");
  mkdirSync(home);
  writeFileSync(join(home, "AGENTS.override.md"), "private marker");
  const items = Array(250).fill({ question: "?", text: "test" });
  const { out, stderr } = run([
    call(1, "ok"),
    packet(2, "tools/call", { name: "batch_judge", arguments: { items } }),
  ]);
  assert.equal(out.length, 2);
  for (const { result } of out) {
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /global instructions/);
  }
  assert.doesNotMatch(JSON.stringify(out) + stderr, /private marker|lev-probe/);
  assert.equal(existsSync(env.TRACE), false);
  env.CODEX_HOME = root;
  assert.equal(
    run([call(2, "ok")]).out[0].result.structuredContent.label,
    "yes",
  );
});

test("warm workers recheck global instructions between batches of one call", (t) => {
  const { env, root, run } = fixture(t, "profile-change");
  env.CODEX_HOME = root;
  env.TRACE = join(root, "AGENTS.md");
  env.LUNA_REQUIRE_CLEAN_PROFILE = "1";
  env.LUNA_MAX_WORKERS = "1";
  const items = Array(501).fill({ question: "?", text: "test" });
  const { out } = run([
    packet(1, "tools/call", {
      name: "batch_judge",
      arguments: { items },
      _meta: { progressToken: 1 },
    }),
  ]);
  assert.equal(out.length, 2);
  assert.equal(out[0].method, "notifications/progress");
  assert.equal(out[1].result.isError, true);
  assert.match(out[1].result.content[0].text, /global instructions/);
});

test("one catalog lookup across workers, structured labels, progress and default metering", (t) => {
  const { env, run } = fixture(t, "trace");
  const items = Array(26).fill({ question: "?", text: "sample" });
  const { out, stderr } = run([
    packet(1, "tools/call", {
      name: "batch_judge",
      arguments: { items },
      _meta: { progressToken: 0 },
    }),
  ]);
  assert.deepEqual(
    out.slice(0, 2).map((x) => x.params.progress),
    [13, 26],
  );
  assert.deepEqual(
    out[2].result.structuredContent.labels,
    Array(26).fill("yes"),
  );
  assert.equal(stderr.match(/"input_tokens":19/g).length, 2);
  assert.equal(readFileSync(env.TRACE, "utf8").match(/catalog/g).length, 1);
});

for (const [flag, pattern] of [
  ["crash", /stopped/],
  ["bad", /Invalid batch JSON/],
  ["malformed", /Invalid Codex completion/],
  ["hang", /timed out/],
  ["missing-params", /Invalid Codex response/],
  ["invalid-utf8", /Invalid Codex response/],
  ["array", /Invalid Codex response/],
  ["commentary", /Invalid batch answer/],
  ["invalid-label", /Invalid batch answer/],
  ["wrong-key", /Invalid batch answer/],
  ["duplicate", /Invalid batch answer count/],
]) {
  test("worker recovers after " + flag, (t) => {
    const { out } = fixture(t, flag === "hang" ? "timeout" : "ok").run([
      call(1, flag),
      call(2, "fine"),
    ]);
    assert.match(out[0].result.content[0].text, pattern);
    assert.equal(out[1].result.structuredContent.label, "yes");
  });
}
function fileFixture(t, mode) {
  const { env, root } = fixture(t, mode);
  return (ext, data, extra = []) => {
    const input = join(root, "in." + ext), output = join(root, "out." + ext);
    writeFileSync(input, data);
    const r = spawnSync(process.execPath, [
      "--import", "./test/mock-codex.mjs", "src/cli.mjs", "judge", input,
      "--column", "text", "--question", "Relevant?", "--output", output, ...extra,
    ], { cwd, env, encoding: "utf8", timeout: 15000 });
    assert.ifError(r.error);
    return { ...r, data: existsSync(output) ? readFileSync(output, "utf8") : null };
  };
}

test("file judge detects unsupported hard links before inference", t => {
  const parent = mkdtempSync(join(tmpdir(), "lev-checkpoint-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const dir = join(parent, "progress");
  const result = fileFixture(t, "no-hard-links")("csv", "text\nhello", ["--checkpoint", dir]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /must support hard links/);
  assert.doesNotMatch(result.stderr, /input_tokens|private/);
  assert.equal(result.data, null);
  assert.equal(existsSync(dir), false);
});

test("file judge explains encoded size limits before submitting a batch", t => {
  const run = fileFixture(t);
  const result = run("json", JSON.stringify([{ text: "private" }, { text: "\u0001".repeat(25000) }]));
  assert.equal(result.status, 1);
  assert.equal(result.data, null);
  assert.match(result.stderr, /Item 1 exceeds the encoded text or choice budget/);
  assert.doesNotMatch(result.stderr, /doctor|input_tokens|private/);
});

test("file judge preserves CSV quotes, newlines and UTF-8 and refuses overwrite", t => {
  const run = fileFixture(t);
  const data = '\uFEFFid,text\r\n1,"a,b""c\nd"\r\n2,été';
  const r = run("csv", data, ["--choices", "keep,drop"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.data, 'id,text,label\r\n1,"a,b""c\nd",keep\r\n2,été,keep\r\n');
  assert.deepEqual(JSON.parse(r.stdout), { rows: 2 });
  const again = run("csv", data);
  assert.equal(again.status, 1);
  assert.equal(again.data, r.data);
  assert.doesNotMatch(again.stderr, /input_tokens/);
});

test("file judge appends JSON labels and rejects malformed records privately", t => {
  const run = fileFixture(t);
  for (const [format, data] of [
    ["json", '[{"text":"private","label":true}]'],
    ["jsonl", '{"text": "private"'],
    ["csv", 'text\n"private'],
    ["json", '[{"text":22}]'],
  ]) {
    const r = run(format, data);
    assert.equal(r.status, 1);
    assert.equal(r.data, null);
    assert.doesNotMatch(r.stderr, /private|input_tokens/);
  }
  const r = run("json", '[{"text":"ok","extra":{"a":true}}]');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.data), [{ text: "ok", extra: { a: true }, label: "yes" }]);
});

test("file judge rejects nested numeric overflow before publishing or sending the row", t => {
  const run = fileFixture(t);
  const row = '{"text":"private","meta":[{"n":-1e400}]}';
  for (const [format, data] of [["json", "[" + row + "]"], ["jsonl", row], ["jsonl", row + "\n"]]) {
    const result = run(format, data);
    assert.equal(result.status, 1);
    assert.equal(result.data, null);
    assert.match(result.stderr, /Non-finite JSON number/);
    assert.doesNotMatch(result.stderr, /private|input_tokens/);
  }
});

test("file judge resumes JSONL after a malformed tail without resubmitting completed chunks", t => {
  const run = fileFixture(t);
  const dir = mkdtempSync(join(tmpdir(), "lev-checkpoint-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const opts = ["--checkpoint", dir];
  const prefix = '{"text":"sample"}\n'.repeat(500);
  const first = run("jsonl", prefix + "{", opts);
  assert.equal(first.status, 1);
  assert.equal(first.data, null);
  assert.match(first.stderr, /"rows_completed":500/);
  const retry = run("jsonl", prefix + '{"text":"last"}', opts);
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal(retry.stderr.match(/"input_tokens":/g).length, 1);
  assert.equal(retry.data.trim().split("\n").length, 501);
  assert.match(retry.data, /"text":"last","label":"yes"/);
});

test("a single worker startup fault recovers before submitting the prompt", (t) => {
  for (const mode of ["stdin", "stdout", "stderr", "fault-exit"]) {
    const { env, run } = fixture(t, mode);
    const { out, stderr } = run([call(1, "ok")]);
    assert.equal(out[0].result.structuredContent.label, "yes");
    const [failure, usage] = stderr.trim().split("\n").map(JSON.parse);
    assert.equal(failure.retry, true);
    assert.equal(failure.phase, mode === "fault-exit" ? "thread" : "initialize");
    assert.equal(usage.input_tokens, 19);
    assert.doesNotMatch(stderr, /private/);
    if (mode === "fault-exit")
      assert.equal(readFileSync(env.TRACE, "utf8"), "thread\nthread\nturn\n");
  }
});

test("metering opt-out silences both recovered failures and usage", (t) => {
  const { env, run } = fixture(t, "fault-exit");
  env.LUNA_METER = "0";
  const { out, stderr } = run([call(1, "ok")]);
  assert.equal(out[0].result.structuredContent.label, "yes");
  assert.equal(stderr, "");
  assert.equal(readFileSync(env.TRACE, "utf8"), "thread\nthread\nturn\n");
});

test("a connection failure without an HTTP response can recover only before submission", (t) => {
  for (const [stage, trace, retries] of [
    ["init", "initialize initialize thread/start turn/start", [true]],
    ["recover", "initialize thread/start initialize thread/start turn/start", [true]],
    ["persistent", "initialize thread/start initialize thread/start", [true, false]],
    ["denied", "initialize thread/start", [false]],
    ["missing", "initialize thread/start", [false]],
    ["turn", "initialize thread/start turn/start", [false]],
  ]) {
    const { env, run } = fixture(t, "connect-" + stage);
    const { out, stderr } = run([call(1, "private")]);
    const requests = readFileSync(env.TRACE, "utf8").trim().split("\n");
    assert.deepEqual(requests, trace.split(" "), stage);
    const records = stderr.trim().split("\n").map(JSON.parse);
    const failures = records.filter(r => r.batch_failure);
    assert.deepEqual(failures.map(f => f.retry), retries, stage);
    assert.ok(failures.every(f => f.batch_failure === "Codex connection failed."));
    assert.doesNotMatch(stderr + JSON.stringify(out), /private/);
    if (retries.at(-1)) {
      assert.equal(out[0].result.structuredContent.label, "yes");
      assert.equal(records.filter(r => r.input_tokens != null).length, 1);
    } else {
      assert.equal(out[0].result.isError, true);
    }
  }
});

test("one replacement per call, no replay after submission or on throttling", (t) => {
  for (const [mode, trace, pattern] of [
    ["fault-503", "thread\nthread\n", /temporarily unavailable/],
    ["fault-429", "thread\n", /rate limit/],
    ["fault-turn", "thread\nturn\n", /temporarily unavailable/],
  ]) {
    const { env, run } = fixture(t, mode);
    const { out, stderr } = run([call(1, "private")]);
    assert.match(out[0].result.content[0].text, pattern);
    assert.doesNotMatch(stderr + JSON.stringify(out), /private/);
    assert.equal(readFileSync(env.TRACE, "utf8"), trace);
    const failures = stderr.trim().split("\n").map(JSON.parse);
    assert.deepEqual(failures.map(f => f.retry), mode === "fault-503" ? [true, false] : [false]);
    assert.equal(failures.at(-1).attempt, failures.length);
  }
  const { env, run } = fixture(t, "fault-503");
  const { out, stderr } = run([packet(1, "tools/call", {
    name: "batch_judge",
    arguments: { items: Array(26).fill({ question: "?", text: "private" }) },
  })]);
  assert.equal(out[0].result.isError, true);
  const failures = stderr.trim().split("\n").map(JSON.parse);
  assert.equal(failures.length, 3);
  assert.equal(failures.filter(f => f.retry).length, 1);
  assert.equal(readFileSync(env.TRACE, "utf8"), "thread\n".repeat(3));
});

test("structured turn failures give safe, specific diagnoses without replay", (t) => {
  const cases = [
    ["rate", /rate limit/],
    ["quota", /usage limit/],
    ["busy", /temporarily unavailable/],
    ["stream", /connection failed/],
    ["limited", /rate limit/],
  ];
  const { out, stderr } = fixture(t, "turn-errors").run(
    cases.map(([flag], i) => call(i + 1, flag)),
  );
  const failures = stderr.trim().split("\n").map(JSON.parse);
  assert.equal(failures.length, cases.length);
  assert.doesNotMatch(stderr + JSON.stringify(out), /private/);
  for (const [i, [, pattern]] of cases.entries()) {
    assert.match(out[i].result.content[0].text, pattern);
    assert.match(failures[i].batch_failure, pattern);
    assert.equal(failures[i].retry, false);
  }
});

test("worker stream failures after turn submission leave the queue usable", (t) => {
  for (const stream of ["stdin", "stdout", "stderr"]) {
    const { out, stderr } = fixture(t, "late-pipe-" + stream).run([
      call(1, "hang"),
      call(2, "ok"),
    ]);
    assert.equal(out[0].result.content[0].text, "Codex worker stream failed");
    assert.equal(out[1].result.structuredContent.label, "yes");
    const failure = JSON.parse(stderr.split("\n")[0]);
    assert.equal(failure.phase, "turn");
    assert.equal(failure.retry, false);
    assert.doesNotMatch(stderr, /private/);
  }
});

test("replacement does not wait indefinitely for inherited pipes", (t) => {
  const { run, env } = fixture(t, "ok");
  const { out } = run([call(1, "hold-pipes"), call(2, "ok")]);
  assert.equal(out[0].result.isError, true);
  assert.equal(out[1].result.structuredContent.label, "yes");
  // The detached fixture self-terminates. It must still be alive at handoff.
  process.kill(Number(readFileSync(env.TRACE)), 0);
});

test("validate thread settings before sending data and reject missing turn IDs", (t) => {
  for (const mode of ["thread-id", "turn-id", "provider", "sandbox"]) {
    const { env, run } = fixture(t, mode);
    const { out } = run([call(1, "private")]);
    assert.match(
      out[0].result.content[0].text,
      /Invalid Codex response|Unexpected Codex worker settings/,
    );
    assert.ok(!existsSync(env.TRACE));
  }
});

test("only the acknowledged turn's final answer counts, even across early or late events", (t) => {
  for (const mode of [
    "other-turn",
    "early",
    "late",
    "ordinary",
    "server-rpc",
  ]) {
    const { env, run } = fixture(t, mode);
    const { out } = run([call(1, "ok")]);
    assert.equal(out[0].result.structuredContent.label, "yes", mode);
    if (mode === "server-rpc")
      assert.equal(readFileSync(env.TRACE, "utf8"), "disabled");
  }
});

test("reported usage survives rejected answers exactly once without replay", (t) => {
  for (const mode of ["ok", "early", "late", "no-meter", "partial", "excess"]) {
    const { out, stderr } = fixture(t, mode).run([
      call(1, "bad"), call(2, "invalid-label"), call(3, "ok"),
    ]);
    assert.deepEqual(out.map(r => !!r.result.isError), [true, true, false]);
    const records = stderr.trim().split("\n").map(JSON.parse);
    const failures = records.filter(r => r.batch_failure);
    assert.deepEqual(failures.map(r => [r.phase, r.retry]), [["decode", false], ["decode", false]]);
    const usage = records.filter(r => "input_tokens" in r);
    if (["no-meter", "partial", "excess"].includes(mode)) assert.equal(usage.length, 0);
    else {
      assert.deepEqual(usage.map(r => r.failed), [true, true, undefined]);
      assert.ok(usage.every(r => r.input_tokens === 19 && r.output_tokens === 3));
    }
    assert.doesNotMatch(stderr, /private/);
  }
});

test("worker telemetry omits invalid values and impossible counts", (t) => {
  for (const mode of ["secret", "excess", "partial", "tier-secret"]) {
    const { env, run } = fixture(t, mode);
    env.LUNA_SERVICE_TIER = "";
    const { out, stderr } = run([call(1, "ok")]);
    assert.equal(out[0].result.structuredContent.label, "yes");
    assert.equal(stderr, "");
  }
});

test("relative temporary paths and equals signs preserve the catalog location", (t) => {
  const { root, env, run } = fixture(t, "trace");
  const temp = join(
    root,
    process.platform === "win32" ? "tmp=profile" : "tmp=profile\\test",
  );
  mkdirSync(temp);
  env.TEMP = env.TMP = env.TMPDIR = relative(cwd, temp) || temp;
  const { out } = run([call(1, "ok")]);
  assert.equal(out[0].result.structuredContent.label, "yes");
});

test("shutdown handles termination signals and output errors during a call", (t) => {
  for (const mode of ["SIGINT", "SIGTERM", "EPIPE"]) {
    const { out, stderr } = fixture(t, mode).run([call(1, "hang")]);
    assert.equal(out.length, 0);
    assert.equal(stderr, "");
  }
});

test("tier mismatch fails closed and unsubscribe errors preserve valid answers", (t) => {
  const { run } = fixture(t, "wrong");
  assert.match(run([call(1, "ok")]).out[0].result.content[0].text, /tier/);
  const { run: again, env } = fixture(t, "unsubscribe");
  env.LUNA_METER = "0";
  const { out, stderr } = again([call(1, "ok")]);
  assert.equal(out[0].result.structuredContent.label, "yes");
  assert.equal(stderr, "");
});

test(
  "ping, active and queued cancellation, and following call",
  { timeout: 10000 },
  async (t) => {
    const { env } = fixture(t);
    const child = spawn(process.execPath, args, { env, cwd });
    t.after(() => child.kill());
    const reader = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    const closed = once(child, "close");
    child.stdin.write(handshake);
    await reader.next();
    child.stdin.write(
      lines([call(1, "hang"), call(2, "hang"), packet(3, "ping")]),
    );
    assert.equal(JSON.parse((await reader.next()).value).id, 3);
    const cancel = (requestId) =>
      packet(undefined, "notifications/cancelled", { requestId });
    child.stdin.end(lines([cancel(2), cancel(1), call(4, "ok")]));
    const next = JSON.parse((await reader.next()).value);
    assert.equal(next.id, 4);
    assert.equal(next.result.structuredContent.label, "yes");
    assert.equal((await closed)[0], 0);
  },
);

test(
  "one profile snapshot per call, next call reloads preferences",
  { timeout: 12000 },
  async (t) => {
    const { env, root } = fixture(t, "trace");
    const file = join(root, ".lev", "config.json");
    const home = join(root, "other");
    mkdirSync(home);
    saveSettings({ home: root }, file);
    const child = spawn(process.execPath, args, { env, cwd });
    t.after(() => child.kill());
    const closed = once(child, "close");
    const reader = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    const items = Array(12).fill({ question: "?", text: "x".repeat(31000) });
    child.stdin.write(handshake);
    await reader.next();
    child.stdin.write(
      lines([
        packet(1, "tools/call", {
          name: "batch_judge",
          arguments: { items },
          _meta: { progressToken: 1 },
        }),
        call(5, "queued"),
      ]),
    );
    assert.equal(
      JSON.parse((await reader.next()).value).method,
      "notifications/progress",
    );
    saveSettings({ home }, file);
    child.stdin.end(lines([call(2, "ok")]));
    for await (const line of reader)
      assert.ok(!JSON.parse(line).result?.isError);
    assert.equal((await closed)[0], 0);
    const trace = readFileSync(env.TRACE, "utf8")
      .split("\n")
      .filter((l) => l.startsWith("{"))
      .map((l) => JSON.parse(l).home);
    assert.deepEqual(trace, [root, root, root, root, home]);
  },
);

test("batch timeouts scale smoothly with item count and encoded bytes", () => {
  assert.equal(batchTimeout(25, 1024), 90000);
  assert.equal(batchTimeout(26, 1024), 91200);
  assert.equal(batchTimeout(44, 1024), 112800);
  assert.equal(batchTimeout(25, 68 * 1024), 135000);
  assert.equal(batchTimeout(25, 128 * 1024), 180000);
  assert.equal(batchTimeout(100, 8192), 180000);
  assert.equal(batchTimeout(300, 8192), 180000);
  assert.equal(batchTimeout(301, 8192), 180600);
  assert.equal(batchTimeout(500, 128 * 1024), 300000);
});

test("worker timer uses UTF-8 bytes sent to Codex for multibyte input", (t) => {
  const { run, env } = fixture(t, "timer-trace");
  const { out } = run([call(1, "界".repeat(6000))]);
  assert.ok(out[0].result.structuredContent);
  const trace = readFileSync(env.TRACE, "utf8");
  const [, delay, bytes] = /^timer (\d+)\nbytes (\d+)$/.exec(trace);
  assert.ok(Number(bytes) >= 18000);
  assert.equal(Number(delay), batchTimeout(1, Number(bytes)));
});

test("validation rejects extra keys, non-objects and sparse batches privately", () => {
  const item = { question: "?", text: "" };
  assert.throws(() => validate({ ...item, privateKey: "secret" }), {
    message: "only question, text and choices are allowed",
  });
  assert.throws(() => validateItems({ items: [item], privateKey: "secret" }), {
    message: "only the items field is allowed",
  });
  for (const items of [
    [item, null],
    [item, , item],
  ]) {
    assert.throws(() => validateItems({ items }), {
      message: "Item 1: expected an item object",
    });
  }
});

test("validation identifies the failing field without echoing values", () => {
  const item = { question: "?", text: "" };
  for (const [change, reason] of [
    [{ question: 1 }, /question must be a string/],
    [{ question: "\ud800" }, /question must be valid Unicode/],
    [{ question: "  " }, /question must not be blank/],
    [{ question: "a".repeat(4097) }, /question.*4096/],
    [{ text: null }, /text must be a string/],
    [{ text: "\udfff" }, /text must be valid Unicode/],
    [{ text: "a".repeat(32769) }, /text.*32768/],
    [{ choices: "yes" }, /choices must be an array/],
    [{ choices: ["yes"] }, /2 to 100/],
    [{ choices: Array(101) }, /2 to 100/],
    [{ choices: ["a", "a"] }, /choices must be unique/],
    [{ choices: ["a", 1] }, /choices\[1\] must be a string/],
    [{ choices: ["a", "\ud800"] }, /choices\[1\].*Unicode/],
    [{ choices: ["a", " "] }, /choices\[1\].*blank/],
    [{ choices: ["a", "😀".repeat(257)] }, /choices\[1\].*256/],
  ])
    assert.throws(() => validate({ ...item, ...change }), reason);
});

test("MCP reports zero-based batch indices before starting workers", (t) => {
  const { env, run } = fixture(t, "trace");
  const items = Array(500).fill({ question: "?", text: "private" });
  items[347] = { ...items[0], choices: ["private", "private"] };
  const { out, stderr } = run([
    packet(1, "tools/call", { name: "batch_judge", arguments: { items } }),
  ]);
  assert.equal(out[0].result.isError, true);
  assert.equal(
    out[0].result.content[0].text,
    "Item 347: choices must be unique",
  );
  assert.doesNotMatch(JSON.stringify(out) + stderr, /private/);
  assert.ok(!existsSync(env.TRACE));
});

test("text, batch, enum and encoded size limits", () => {
  assert.throws(() => validate({ question: "?", text: "a".repeat(32769) }));
  assert.throws(() => validateItems({ items: Array(10001) }));
  const items = Array.from({ length: 11 }, (_, i) => ({
    question: "?",
    text: "",
    choices: Array.from({ length: 100 }, (_, j) => i + "-" + j),
  }));
  assert.deepEqual(
    splitJobs(items, 500).map((j) => j.length),
    [10, 1],
  );
  assert.throws(
    () => splitJobs([{ ...items[0], text: "\0".repeat(32768) }], 1),
    /budget/,
  );
  assert.equal(splitJobs(Array(500).fill(items[0]), 500).length, 1);
});

test("catalog failures are actionable and do not expose raw diagnostics", (t) => {
  const { out } = fixture(t, "catalog-error").run([call(1, "ok")]);
  assert.match(out[0].result.content[0].text, /bundled model catalog/);
  assert.doesNotMatch(JSON.stringify(out), /private diagnostic/);
});

test("benchmark rejects invalid rows, JSON and UTF-8 privately", (t) => {
  const { root, env } = fixture(t);
  const file = join(root, "dataset.json");
  for (const [data, pattern] of [
    ["[null]", /Item 0: expected an item object/],
    ['[{"text":PRIVATE_MARK}]', /valid UTF-8 JSON/],
    [
      Buffer.concat([
        Buffer.from('[{"text":"'),
        Buffer.from([255]),
        Buffer.from('","question":"?","expected":"yes"}]'),
      ]),
      /valid UTF-8 JSON/,
    ],
  ]) {
    writeFileSync(file, data);
    const r = spawnSync(process.execPath, ["benchmarks/run.mjs", file], {
      cwd,
      env,
      encoding: "utf8",
    });
    assert.equal(r.status, 1);
    assert.match(r.stderr, pattern);
    assert.doesNotMatch(r.stderr, /PRIVATE|TypeError/);
  }
});

test("the benchmark runner validates input and completes a simulated MCP session", (t) => {
  const { env } = fixture(t);
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "./test/mock-codex.mjs",
      "benchmarks/run.mjs",
      "examples/questions.json",
      "--live",
      "--by-question",
    ],
    {
      cwd,
      env: { ...env, NODE_OPTIONS: "--import=./test/mock-codex.mjs" },
      encoding: "utf8",
      timeout: 12000,
    },
  );
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.items, 3);
  assert.deepEqual(report.byQuestion["Is there a deadline?"], {
    items: 2,
    correct: 1,
  });
  assert.equal(report.meteredRequests, 1);
  assert.equal(report.input, 19);
  const incomplete = spawnSync(
    process.execPath,
    ["benchmarks/run.mjs", "examples/questions.json", "--live"],
    {
      cwd,
      env: {
        ...env,
        FAKE_CODEX: "no-meter",
        NODE_OPTIONS: "--import=./test/mock-codex.mjs",
      },
      encoding: "utf8",
      timeout: 12000,
    },
  );
  const partial = JSON.parse(incomplete.stdout);
  assert.equal(partial.meteringComplete, false);
  assert.equal(partial.input, null);
});
test("private upstream diagnostics and home paths never reach tool results", (t) => {
  for (const mode of ["rpc-private", "turn-private", "out"]) {
    const { env, root, run } = fixture(t, mode);
    env.CODEX_HOME = root;
    const { out, stderr } = run([call(1, "ok")]);
    assert.equal(out[0].result.isError, true);
    const message = out[0].result.content[0].text;
    assert.ok(!(message + stderr).includes(root));
    assert.doesNotMatch(message + stderr, /PrivatePath|private@example/);
    const events = stderr.trim().split("\n").map(JSON.parse);
    assert.equal(events.at(-1).batch_failure, message);
    if (mode === "turn-private") {
      assert.equal(events.length, 2);
      assert.equal(events[0].failed, true);
      assert.equal(events[0].input_tokens, 19);
    } else assert.equal(events.length, 1);
  }
});

test("oversized frames recover at LF and output estimates include escaped labels", async () => {
  const seen = [];
  for await (const frame of frames([
    Buffer.alloc(MAX_FRAME),
    Buffer.from("x\n{}\n"),
  ]))
    seen.push(frame?.toString() ?? null);
  assert.deepEqual(seen, [null, "{}"]);
  assert.throws(
    () => checkOutput(Array(1000).fill({ choices: ["\0".repeat(256), "no"] })),
    /reply/,
  );
  assert.doesNotThrow(() =>
    validate({ question: "?", text: "😀".repeat(32768) }),
  );
  assert.throws(() => validate({ question: "?", text: "😀".repeat(32769) }));
});

test("small document workloads use workers for every split", async () => {
  const calls = [];
  const pool = Array.from({ length: 10 }, (_, i) => ({
    async run(group) {
      calls.push(i);
      return JSON.stringify(group.map(() => "yes"));
    },
  }));
  await adaptiveBulk(
    Array(20).fill({
      question: "?",
      text: "x".repeat(30720),
      choices: ["yes", "no"],
    }),
    pool,
  );
  assert.deepEqual(calls, [0, 1, 2, 3, 4]);
});

test("initialization is mandatory and pending calls are bounded", (t) => {
  const { env, run } = fixture(t);
  const r = spawnSync(process.execPath, args, {
    cwd,
    env,
    input: lines([
      call(1, "ok"),
      { ...hello, params: { protocolVersion: "x" } },
      hello,
      call(2, "ok"),
    ]),
    encoding: "utf8",
    timeout: 5000,
  });
  assert.deepEqual(
    r.stdout
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l).error?.code),
    [-32002, -32602, undefined, -32002],
  );
  const { out } = run([
    ...Array.from({ length: 33 }, (_, i) => call(i + 1, "hang")),
    ...Array.from({ length: 32 }, (_, i) =>
      packet(undefined, "notifications/cancelled", { requestId: i + 1 }),
    ),
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].error.code, -32000);
});

test(
  "hung unsubscribe still returns the completed answer",
  { timeout: 6500 },
  (t) => {
    const { out } = fixture(t, "stall").run([call(1, "ok")]);
    assert.equal(out[0].result.structuredContent.label, "yes");
  },
);

for (const mode of process.platform === "win32"
  ? ["delay", "desktop-delay"]
  : ["delay"])
  test(
    "cancellation aborts discovery and retry succeeds: " + mode,
    { timeout: 9000 },
    async (t) => {
      const { env } = fixture(t, mode);
      const child = spawn(process.execPath, args, { env, cwd });
      t.after(() => child.kill());
      const closed = once(child, "close");
      const reader = createInterface({ input: child.stdout })[
        Symbol.asyncIterator
      ]();
      child.stdin.write(handshake + lines([call(1, "ok")]));
      await reader.next();
      for (let n = 0; n < 150 && !existsSync(env.TRACE); n++) await pause(20);
      child.stdin.end(
        lines([
          packet(undefined, "notifications/cancelled", { requestId: 1 }),
          call(2, "ok"),
        ]),
      );
      const reply = JSON.parse((await reader.next()).value);
      assert.equal(reply.id, 2);
      assert.equal(reply.result.structuredContent.label, "yes");
      assert.equal((await closed)[0], 0);
      assert.equal(readFileSync(env.TRACE, "utf8"), "waiting aborted");
    },
  );

test(
  "failed Desktop discovery is private and retried",
  { skip: process.platform !== "win32" },
  (t) => {
    const { out, stderr } = fixture(t, "retry").run([
      call(1, "ok"),
      call(2, "ok"),
    ]);
    assert.match(
      out[0].result.content[0].text,
      /could not check Codex Desktop/,
    );
    assert.doesNotMatch(
      stderr + JSON.stringify(out),
      /private discovery failure/,
    );
    assert.equal(out[1].result.structuredContent.label, "yes");
  },
);

test("pinned profiles receive CLI login guidance without paths", (t) => {
  const { env, root, run } = fixture(t, "out");
  env.CODEX_HOME = root;
  const message = run([call(1, "ok")]).out[0].result.content[0].text;
  assert.match(message, /codex login/);
  assert.doesNotMatch(message, /Desktop|lev-probe-/);
});

test("recycling waits for worker exit and handles cleanup errors", (t) => {
  const { env, run } = fixture(t, "lifecycle");
  const { out, stderr } = run([call(1, "ok"), call(2, "ok")]);
  assert.ok(out.every((r) => r.result.structuredContent.label === "yes"));
  assert.equal(readFileSync(env.TRACE, "utf8").trim(), "start end start end");
  assert.match(stderr, /temporary workspace/);
  assert.doesNotMatch(stderr, /private cleanup path/);
});
test("cold relay starts before the flush deadline and a missing relay leaves replies intact", (t) => {
  for (const mode of ["slow-relay", "missing-relay"]) {
    const { out, stderr } = fixture(t, mode).run([call(1, "ok")]);
    assert.equal(out[0].result.structuredContent.label, "yes");
    if (mode === "slow-relay") assert.equal(JSON.parse(stderr).input_tokens, 19);
    else assert.equal(stderr, "");
  }
});

test("cancelled queued calls immediately release IDs, slots and bytes", (t) => {
  const cancel = (requestId) =>
    packet(undefined, "notifications/cancelled", { requestId });
  const ids = Array.from({ length: 31 }, (_, i) => i + 2);
  const { run } = fixture(t);
  const { out } = run([
    call(1, "hang"),
    ...ids.map((id) => call(id, "hang")),
    ...ids.map(cancel),
    call(2, "ok"),
    cancel(1),
  ]);
  assert.deepEqual(
    out.map((r) => [r.id, r.result?.structuredContent.label]),
    [[2, "yes"]],
  );
  const big = (id) => ({
    ...call(id, "ok"),
    padding: "x".repeat(6 * 1024 * 1024),
  });
  const result = run([
    call(1, "hang"),
    big(2),
    big(3),
    cancel(2),
    big(4),
    cancel(3),
    cancel(1),
  ]);
  assert.deepEqual(
    result.out.map((r) => [r.id, r.result?.structuredContent.label]),
    [[4, "yes"]],
  );
});

test("malformed UTF-8 and unpaired surrogates are rejected before inference", (t) => {
  const raw = Buffer.from(
    lines([call(1, "~"), call(2, "\ud800"), call(3, "😀")]),
  );
  raw[raw.indexOf(126)] = 255;
  const { out } = fixture(t).run(raw);
  assert.equal(out[0].error.code, -32700);
  assert.equal(out[1].result.isError, true);
  assert.equal(out[2].result.structuredContent.label, "yes");
  for (const override of [
    { question: "\udc00" },
    { choices: ["ok", "\ud800"] },
  ])
    assert.throws(() => validate({ question: "?", text: "ok", ...override }));
});

test("late cancellation during stdout drain leaves the worker warm", (t) => {
  const { env } = fixture(t);
  env.LUNA_MAX_WORKERS = "1";
  const probe = `
    import { PassThrough, Writable } from "node:stream";
    import { workerPool } from "./src/engine.mjs";
    const input = new PassThrough();
    const worker = workerPool(1)[0];
    let closes = 0;
    worker.close = () => { closes++; };
    worker.run = async () => '["yes"]';
    const sink = new Writable({ highWaterMark: 1, write(chunk, enc, done) {
      const { id } = JSON.parse(chunk);
      if (id === 1) {
        input.write(${JSON.stringify(lines([packet(undefined, "notifications/cancelled", { requestId: 1 })]))});
        setImmediate(() => {
          console.error("while draining", closes);
          input.end(${JSON.stringify(lines([call(2, "ok")]))});
          done();
        });
      } else {
        if (id === 2) console.error("second reply", closes);
        done();
      }
    }});
    Object.defineProperty(process, "stdin", { value: input });
    Object.defineProperty(process, "stdout", { value: sink });
    input.write(${JSON.stringify(handshake + lines([call(1, "ok")]))});
    await import("./src/lev.mjs");
    console.error("shutdown", closes);
  `;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", probe], {
    env, cwd, encoding: "utf8", timeout: 8000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stderr.trim().split(/\r?\n/), [
    "while draining 0", "second reply 0", "shutdown 1",
  ]);
});

test("slow stdout bounds buffering and resumes without losing replies", (t) => {
  const { env } = fixture(t);
  const probe = String.raw`
 import {Writable} from "node:stream";
 let count=0,peak=0,largest=0;
 const sink=new Writable({highWaterMark:1024,write(chunk,enc,done){
 largest=Math.max(largest,chunk.length);
 count++;setTimeout(()=>{peak=Math.max(peak,sink.writableLength);done()},2);
 }});
 Object.defineProperty(process,"stdout",{value:sink});
 await import("./src/lev.mjs");
 sink.end(()=>console.error(JSON.stringify({count,peak,largest})));
 `;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", probe], {
    env,
    cwd,
    input:
      handshake +
      lines(Array.from({ length: 100 }, (_, i) => packet(i + 1, "tools/list"))),
    encoding: "utf8",
    timeout: 8000,
  });
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stderr);
  assert.equal(report.count, 101);
  // A tools/list response can itself exceed 8 KiB as schemas grow. At most
  // one write may cross the sink's 1024-byte high water mark before drain.
  assert.ok(report.peak < 1024 + report.largest);
});

test("missing CLI and real authentication failures are distinguished from request IDs", (t) => {
  for (const [mode, pattern] of [
    ["absent", /Install @openai\/codex/],
    ["401", /Codex request failed/],
    ["http-401", /codex login/],
    ["14012", /Codex request failed/],
  ]) {
    const { out } = fixture(t, mode).run([call(1, "ok")]);
    assert.match(out[0].result.content[0].text, pattern);
  }
});

test("launcher passes stdin EOF to its nested worker on shutdown", (t) => {
  const { run, env } = fixture(t, "launcher");
  assert.equal(
    run([call(1, "ok")]).out[0].result.structuredContent.label,
    "yes",
  );
  assert.equal(readFileSync(env.TRACE, "utf8"), "exited 0");
});

test("historical balanced scheduler executes 20 mixed batches without regrouping", (t) => {
  const { env, root } = fixture(t, "balanced-edge");
  Object.assign(env, { LUNA_CACHE_DIR: join(root, "cache"), LUNA_STATS: "1" });
  const result = spawnSync(
    process.execPath,
    ["--import", "./test/mock-codex.mjs", "benchmarks/scheduler.mjs", "edge", "after", "--live"],
    { env, cwd, encoding: "utf8", timeout: 20000 },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.batches, 20);
  assert.equal(report.meteredRequests, 20);
  assert.equal(existsSync(env.LUNA_CACHE_DIR), false);
  assert.equal(existsSync(join(root, ".lev", "usage.jsonl")), false);
});

test("scheduler suppresses all totals when a usage field is missing", (t) => {
  const { env } = fixture(t, "partial");
  const r = spawnSync(
    process.execPath,
    [
      "--import",
      "./test/mock-codex.mjs",
      "benchmarks/scheduler.mjs",
      "mixed",
      "after",
      "--live",
    ],
    { env, cwd, encoding: "utf8", timeout: 10000 },
  );
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.meteringComplete, false);
  assert.deepEqual(
    [report.input, report.cached, report.output],
    [null, null, null],
  );
});

const orderedItems = Array.from({ length: 276 }, (_, i) => ({
  question: "?",
  text: "sample",
  choices: [String(i), "other"],
}));
const orderedBatch = (id, flag, progress = false) =>
  packet(id, "tools/call", {
    name: "batch_judge",
    arguments: {
      items: [{ ...orderedItems[0], text: flag }, ...orderedItems.slice(1)],
    },
    _meta: progress ? { progressToken: id } : undefined,
  });

test("elevated pool drains a failed batch and recovers in order", (t) => {
  const { env, run, root } = fixture(t, "trace");
  env.LUNA_MAX_WORKERS = "maximum";
  env.TEMP = env.TMP = env.TMPDIR = root;
  const { out } = run([
    packet(1, "tools/list", {}),
    orderedBatch(2, "crash"),
    orderedBatch(3, "ok"),
  ]);
  const tool = out[0].result.tools.find((x) => x.name === "batch_judge");
  assert.match(tool.description, /Worker limit: 50\./);
  assert.match(out[1].result.content[0].text, /stopped/);
  assert.deepEqual(
    out[2].result.structuredContent.labels,
    orderedItems.map((x) => x.choices[0]),
  );
  assert.equal(readFileSync(env.TRACE, "utf8").match(/catalog/g).length, 1);
  if (process.platform === "win32")
    assert.equal(readFileSync(env.TRACE, "utf8").match(/desktop/g).length, 1);
  assert.deepEqual(
    readdirSync(root).filter((name) => name.startsWith("lev-")),
    [],
  );
});

test(
  "cancel after progress and reuse an elevated pool",
  { timeout: 20000 },
  async (t) => {
    const { env } = fixture(t);
    env.LUNA_MAX_WORKERS = "12";
    const child = spawn(process.execPath, args, { env, cwd });
    let diagnostics = "";
    child.stderr.setEncoding("utf8").on("data", chunk => { diagnostics += chunk; });
    t.after(() => child.kill());
    const reader = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    const closed = once(child, "close");
    child.stdin.write(handshake + lines([orderedBatch(1, "hang", true)]));
    await reader.next();
    assert.equal(
      JSON.parse((await reader.next()).value).method,
      "notifications/progress",
    );
    child.stdin.end(
      lines([
        packet(undefined, "notifications/cancelled", { requestId: 1 }),
        orderedBatch(2, "ok"),
      ]),
    );
    const replies = [];
    for await (const line of reader) {
      const message = JSON.parse(line);
      if (message.id !== undefined) replies.push(message);
    }
    assert.equal((await closed)[0], 0, diagnostics);
    assert.deepEqual(
      replies.map((r) => r.id),
      [2],
    );
    assert.deepEqual(
      replies[0].result.structuredContent.labels,
      orderedItems.map((x) => x.choices[0]),
    );
  },
);

test("Windows retires a slow worker after EOF and reuses its slot", {
  skip: process.platform !== "win32",
}, (t) => {
  const { env, run } = fixture(t, "slow-exit");
  env.LUNA_MAX_WORKERS = "1";
  const { out } = run([call(1, "bad"), call(2, "ok")]);
  assert.match(out[0].result.content[0].text, /Invalid batch JSON/);
  assert.equal(out[1].result.structuredContent.label, "yes");
  assert.equal(readFileSync(env.TRACE, "utf8"), "taskkill");
});

test("benchmark gives one worker time for all twenty waves", (t) => {
  const { env, root } = fixture(t, "benchmark-timeout");
  env.NODE_OPTIONS = "--import=./test/mock-codex.mjs";
  env.LUNA_MAX_WORKERS = "1";
  const file = join(root, "rows.json");
  writeFileSync(
    file,
    JSON.stringify(
      Array(10000).fill({ question: "?", text: "ok", expected: "yes" }),
    ),
  );
  const result = spawnSync(
    process.execPath,
    ["benchmarks/run.mjs", file, "--live"],
    {
      cwd,
      env,
      encoding: "utf8",
      timeout: 20000,
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(env.TRACE, "utf8"), "6200000");
  const report = JSON.parse(result.stdout);
  assert.deepEqual(
    [
      report.workerLimit,
      report.workers,
      report.scheduledRequests,
      report.correct,
      report.meteringComplete,
    ],
    [1, 1, 20, 10000, true],
  );
});

test("cached, mixed and unmetered batches share budget and history accounting", t => {
  const { root, env, run } = fixture(t);
  Object.assign(env, { LUNA_CACHE_DIR: join(root, "cache"), LUNA_STATS: "1",
    CODEX_HOME: root, LUNA_MAX_WORKERS: "2" });
  // The random temporary home participates in the key. Avoid slot collisions.
  const slots = new Map();
  for (let i = 0; i < 100 && slots.size < 28; i++) {
    const item = { question: "Relevant?", text: "row " + i, choices: ["yes", "no"] };
    const key = cacheKey(item, { home: root, tier: "standard" });
    slots.set(key.slice(0, 4), item);
  }
  assert.equal(slots.size, 28);
  const rows = [...slots.values()];
  const batch = items => packet(1, "tools/call", {
    name: "batch_judge", arguments: { items, budget: { max_tokens: 100000 } },
  });
  const history = () => JSON.parse(readFileSync(join(root, ".lev", "usage.jsonl"), "utf8")
    .trim().split("\n").at(-1));
  const items = rows.slice(0, 26);
  const warm = run([batch(items)]);
  assert.equal(warm.stderr.match(/"input_tokens":/g)?.length, 2);
  const hit = run([batch(items)]);
  assert.deepEqual(hit.out[0].result.structuredContent.labels, Array(26).fill("yes"));
  assert.equal(hit.stderr, "");
  const saved = history();
  assert.deepEqual([saved.completed_items, saved.batches, saved.unmetered_batches,
    saved.failed_calls, saved.input_tokens, saved.output_tokens], [26, 2, 0, 0, 0, 0]);
  items[0] = rows[26];
  const mixed = run([batch(items)]);
  assert.equal(mixed.stderr.match(/"input_tokens":/g)?.length, 1);
  const partial = history();
  assert.deepEqual([partial.completed_items, partial.unmetered_batches,
    partial.input_tokens, partial.output_tokens], [26, 0, 19, 3]);
  env.FAKE_CODEX = "no-meter";
  items[0] = rows[27];
  const missing = run([batch(items)]);
  assert.match(missing.out[0].result.content[0].text, /without token usage/);
  assert.equal(history().unmetered_batches, 1);
  assert.equal(history().failed_calls, 1);
});

test("history write failures warn once without dropping replies when metering is off", t => {
  const { env, root, run } = fixture(t);
  Object.assign(env, { LUNA_STATS: "1", LUNA_METER: "0", LUNA_PROJECT: "private-name" });
  mkdirSync(join(root, ".lev", "usage.jsonl"), { recursive: true });
  const { out, stderr } = run([call(1, "ok"), call(2, "ok")]);
  assert.deepEqual(out.map(r => r.result.structuredContent.label), ["yes", "yes"]);
  assert.equal(stderr.trim(), "Lev: could not save usage statistics.");
});

test("cache write failures warn once without exposing the directory or dropping replies", (t) => {
  const { env, root, run } = fixture(t);
  env.LUNA_CACHE_DIR = join(root, "private-name");
  writeFileSync(env.LUNA_CACHE_DIR, "");
  const { out, stderr } = run([call(1, "ok"), call(2, "ok")]);
  assert.deepEqual(out.map(r => r.result.structuredContent.label), ["yes", "yes"]);
  assert.equal(stderr.match(/cache unavailable/g).length, 1);
  assert.doesNotMatch(stderr, /private-name/);
});

test("persistent cache skips repeated turns and tolerates damaged records", (t) => {
  const { env, root, run } = fixture(t);
  env.LUNA_CACHE_DIR = join(root, "cache");
  const dir = join(env.LUNA_CACHE_DIR, "lev-v2");
  const request = call(1, "private sample");
  assert.match(run([request]).stderr, /input_tokens/);
  const hit = run([request]);
  assert.equal(hit.out[0].result.structuredContent.label, "yes");
  assert.equal(hit.stderr, "");
  const sub = join(dir, readdirSync(dir)[0]);
  const file = join(sub, readdirSync(sub)[0]);
  assert.doesNotMatch(readFileSync(file, "utf8"), /private sample|deadline|yes/);
  for (const broken of ["{", "null"]) {
    writeFileSync(file, broken);
    const { stderr } = run([request]);
    assert.match(stderr, /input_tokens/);
    assert.doesNotMatch(stderr, /cache unavailable/);
  }
  const item = request.params.arguments;
  const other = { ...item, choices: ["no", "yes"] };
  const mixed = packet(2, "tools/call", { name: "batch_judge",
    arguments: { items: [item, other, other, item] } });
  const result = run([mixed]);
  assert.deepEqual(result.out[0].result.structuredContent.labels, ["yes", "no", "no", "yes"]);
  assert.equal(run([mixed]).stderr, "");
  env.CODEX_HOME = root;
  assert.match(run([request]).stderr, /input_tokens/);
});
