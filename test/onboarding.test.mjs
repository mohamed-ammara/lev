import { cwd, handshake, cleanEnv } from "./helpers.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  readFileSync,
  existsSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { profiles, settings, saveSettings } from "../src/config.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "lev-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const file = join(root, ".lev", "config.json");
  const home = join(root, ".codex2");
  mkdirSync(home);
  const run = (command, input = "", env = {}) => {
    const result = spawnSync(
      process.execPath,
      ["--import", "./test/mock-codex.mjs", "src/cli.mjs", command],
      {
        cwd,
        input,
        encoding: "utf8",
        timeout: 12000,
        env: {
          ...cleanEnv(),
          NODE_OPTIONS: "",
          HOME: root,
          USERPROFILE: root,
          CODEX_HOME: "",
          LUNA_SERVICE_TIER: "",
          FAKE_CODEX: "ok",
          ...env,
        },
      },
    );
    assert.ifError(result.error);
    assert.doesNotMatch(result.stdout + result.stderr, /private@example/);
    return result;
  };
  return { root, home, file, run };
}

test("setup checks the selected profile, saves only preferences and prints a usable entry", (t) => {
  const { home, file, run, root } = fixture(t);
  mkdirSync(join(root, "other"));
  assert.deepEqual(profiles(root, ""), [home]);
  const r = run("setup", "2\npriority\ny\n", { EXPECT_HOME: home });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file)), { home, tier: "priority" });
  const entry = JSON.parse(r.stdout.slice(r.stdout.indexOf("{"))).mcpServers
    .lev;
  assert.ok(existsSync(entry.args[0]));
  assert.deepEqual(entry.env, {
    CODEX_HOME: home,
    LUNA_SERVICE_TIER: "priority",
  });
  const check = run("doctor", "", { EXPECT_HOME: home });
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /gpt-6-luna/);
  assert.deepEqual(
    settings({ CODEX_HOME: root, LUNA_SERVICE_TIER: "standard" }, file),
    { home: root, tier: "standard" },
  );
});

test("setup preserves previous settings on failure, EOF or cancellation and supports inheritance", (t) => {
  const { file, run, home } = fixture(t);
  saveSettings({ home, tier: "priority" }, file);
  const before = readFileSync(file, "utf8");
  for (const [input, mode, status] of [
    ["1\n\ny\n", "out", 1],
    ["1\n\nn\n", "ok", 0],
    ["1\n\n", "ok", 1],
    ["99\n", "ok", 1],
    ["1\nbad\n", "ok", 1],
  ]) {
    assert.equal(run("setup", input, { FAKE_CODEX: mode }).status, status);
    assert.equal(readFileSync(file, "utf8"), before);
  }
  writeFileSync(file, "{");
  assert.match(run("doctor").stderr, /lev setup/);
  assert.equal(run("setup", "\ninherit\ny\n").status, 0);
  assert.deepEqual(JSON.parse(readFileSync(file)), {});
});

test("doctor returns actionable failures without writing preferences", (t) => {
  const { file, run } = fixture(t);
  for (const [mode, message] of [
    ["absent", /@openai\/codex/],
    ["out", /codex login/],
    ["api", /codex login/],
    ["missing", /missing from/],
    ["high", /Luna Low is unavailable/],
    ["cursor", /Invalid Codex model list/],
    ["malformed", /Invalid Codex model list/],
  ]) {
    const r = run("doctor", "", { FAKE_CODEX: mode });
    assert.equal(r.status, 1);
    assert.match(r.stderr, message);
  }
  assert.equal(existsSync(file), false);
});

test("serve keeps stdout protocol-only and returns login guidance in tool errors", (t) => {
  const { run } = fixture(t);
  const r = run(
    "serve",
    handshake +
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "judge",
          arguments: { question: "yes?", text: "example" },
        },
      }) +
      "\n",
    { FAKE_CODEX: "out" },
  );
  assert.equal(r.status, 0, r.stderr);
  const { result } = JSON.parse(r.stdout.trim().split("\n").at(-1));
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /codex login/);
});

test("malformed preferences fail closed and missing home enumeration is safe", (t) => {
  const { root, file } = fixture(t);
  saveSettings({}, file);
  for (const value of [
    { home: false },
    { tier: 0 },
    { tier: null },
    { home: "" },
  ]) {
    writeFileSync(file, JSON.stringify(value));
    assert.throws(() => settings({}, file), /Invalid Lev/);
  }
  assert.deepEqual(profiles(join(root, "missing"), ""), []);
});
