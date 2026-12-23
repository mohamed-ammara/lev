import { cwd, handshake, mockDesktop, cleanEnv } from "./helpers.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  mkdirSync,
  readFileSync,
  existsSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import {
  desktopQuery,
  posixCodex,
  profiles,
  settings,
  saveSettings,
  windowsCodex,
} from "../src/config.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "lev-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  mockDesktop(root);
  const file = join(root, ".lev", "config.json");
  const home = join(root, ".codex2");
  mkdirSync(home);
  const run = (command, input = "", env = {}, directory = cwd) => {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        new URL("./mock-codex.mjs", import.meta.url).href,
        join(cwd, "src/cli.mjs"),
        command,
      ],
      {
        cwd: directory,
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

test("doctor and setup exit after a late workspace warning on piped stderr", (t) => {
  const { root, run } = fixture(t);
  for (const command of ["doctor", "setup"]) {
    const result = run(command, command === "setup" ? "1\nstandard\nn\n" : "", {
      FAKE_CODEX: "lifecycle", TRACE: join(root, "trace"),
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Signed in with ChatGPT/);
    assert.match(result.stderr, /could not remove a temporary workspace/);
    assert.doesNotMatch(result.stderr, /private cleanup path/);
  }
});

test("doctor warns about global instructions and setup preserves the clean profile check", (t) => {
  const { root, home, run } = fixture(t);
  writeFileSync(join(home, "AGENTS.md"), "private sentinel");
  const normal = run("doctor", "", { CODEX_HOME: home });
  assert.equal(normal.status, 0);
  assert.match(normal.stderr, /global instructions/);
  assert.doesNotMatch(normal.stderr, /private sentinel/);
  const strict = { LUNA_REQUIRE_CLEAN_PROFILE: "1" };
  assert.equal(run("doctor", "", { ...strict, CODEX_HOME: home }).status, 1);
  assert.equal(
    run("doctor", "", { LUNA_REQUIRE_CLEAN_PROFILE: "typo" }).status,
    1,
  );
  const setup = run("setup", root + "\ninherit\ny\n", strict);
  assert.equal(setup.status, 0, setup.stderr);
  const entry = JSON.parse(setup.stdout.slice(setup.stdout.indexOf("{")))
    .mcpServers.lev;
  assert.equal(entry.env.LUNA_REQUIRE_CLEAN_PROFILE, "1");
});

test("cache settings are checked before startup and carried in the MCP entry", t => {
  const { root, run, file } = fixture(t);
  for (const command of ["setup", "doctor", "serve"]) {
    const result = run(command, "", { LUNA_CACHE_DIR: "private-path" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /LUNA_CACHE_DIR/);
    assert.doesNotMatch(result.stderr, /private-path/);
    assert.equal(result.stdout, "");
  }
  const env = { LUNA_CACHE_DIR: join(root, "cache") };
  const result = run("setup", "1\ninherit\ny\n", env);
  assert.equal(result.status, 0, result.stderr);
  const entry = JSON.parse(result.stdout.slice(result.stdout.indexOf("{"))).mcpServers.lev;
  assert.deepEqual(entry.env, env);
  assert.deepEqual(JSON.parse(readFileSync(file)), {});
});

test("setup preserves explicit metering and rejects invalid values before saving", (t) => {
  const { run, file } = fixture(t);
  for (const value of ["", "typo"]) {
    const result = run("setup", "1\nstandard\ny\n", { LUNA_METER: value });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /LUNA_METER/);
    assert.equal(existsSync(file), false);
  }
  for (const value of ["0", "1"]) {
    const result = run("setup", "1\ninherit\ny\n", { LUNA_METER: value });
    assert.equal(result.status, 0, result.stderr);
    const entry = JSON.parse(result.stdout.slice(result.stdout.indexOf("{"))).mcpServers.lev;
    assert.deepEqual(entry.env, { LUNA_METER: value });
    assert.deepEqual(JSON.parse(readFileSync(file)), {});
    const check = run("serve", handshake + JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "judge", arguments: { question: "OK?", text: "test" } },
    }) + "\n", entry.env);
    assert.equal(check.status, 0);
    assert.match(check.stdout, /"label":"yes"/);
    if (value === "0") assert.equal(check.stderr, "");
    else assert.equal(JSON.parse(check.stderr).input_tokens, 19);
  }
  assert.equal(run("serve", handshake, { LUNA_METER: "2" }).status, 1);
});

test("usage history settings fail before startup and setup prints only explicit options", t => {
  const { run, file } = fixture(t);
  for (const env of [{ LUNA_STATS: "typo" }, { LUNA_STATS: "1", LUNA_PROJECT: "private name!" }]) {
    for (const command of ["setup", "doctor", "serve"]) {
      const result = run(command, "", env);
      assert.equal(result.status, 1);
      assert.match(result.stderr, env.LUNA_PROJECT ? /LUNA_PROJECT/ : /LUNA_STATS/);
      assert.doesNotMatch(result.stderr, /private name|typo/);
      assert.equal(result.stdout, "");
    }
    assert.equal(existsSync(file), false);
  }
  for (const env of [{ LUNA_STATS: "0" }, { LUNA_STATS: "1", LUNA_PROJECT: "work" }]) {
    const result = run("setup", "1\ninherit\ny\n", env);
    assert.equal(result.status, 0, result.stderr);
    const entry = JSON.parse(result.stdout.slice(result.stdout.indexOf("{"))).mcpServers.lev;
    assert.deepEqual(entry.env, env);
    assert.deepEqual(JSON.parse(readFileSync(file)), {});
  }
});

test("setup checks the default profile, never the workspace, for empty CODEX_HOME", (t) => {
  const { root, run, file } = fixture(t);
  const dir = join(root, ".codex");
  mkdirSync(dir);
  const strict = { LUNA_REQUIRE_CLEAN_PROFILE: "1" };
  const chooseDefault = (env) => run("setup", "1\ninherit\nn\n", env, root);
  writeFileSync(join(root, "AGENTS.md"), "workspace");
  assert.equal(chooseDefault(strict).status, 0);
  rmSync(join(root, "AGENTS.md"));
  for (const name of ["AGENTS.md", "AGENTS.override.md"]) {
    writeFileSync(join(dir, name), "private marker");
    for (const command of ["doctor", "setup"]) {
      const invoke = (env) =>
        command === "setup" ? chooseDefault(env) : run("doctor", "", env, root);
      for (const [env, status] of [
        [{}, 0],
        [strict, 1],
      ]) {
        const result = invoke(env);
        assert.equal(result.status, status);
        assert.match(result.stderr, /global instructions/);
        assert.doesNotMatch(result.stderr, /private marker/);
      }
    }
    rmSync(join(dir, name));
  }
  assert.equal(existsSync(file), false);
});

test("invalid clean-profile settings fail before prompts, protocol or authentication", (t) => {
  const { run } = fixture(t);
  for (const value of ["typo", ""]) {
    const env = { LUNA_REQUIRE_CLEAN_PROFILE: value, FAKE_CODEX: "out" };
    for (const command of ["setup", "doctor", "serve"]) {
      const r = run(command, "", env);
      assert.equal(r.status, 1);
      assert.equal(r.stdout, "");
      assert.equal(
        r.stderr.trim(),
        "Lev: Set LUNA_REQUIRE_CLEAN_PROFILE to 0 or 1.",
      );
    }
    for (const command of ["--help", "-v"])
      assert.equal(run(command, "", env).status, 0);
  }
});

test(
  "POSIX checks and launches the same profile through a symlink followed by ..",
  { skip: process.platform === "win32" },
  (t) => {
    const { root, file, run } = fixture(t);
    const target = join(root, "other", "profile");
    mkdirSync(target, { recursive: true });
    mkdirSync(join(root, "profile"));
    mkdirSync(join(root, "other", "sub"));
    symlinkSync(join(root, "other", "sub"), join(root, "link"));
    const raw = root + "/link/../profile";
    const home = realpathSync.native(target);
    const env = {
      CODEX_HOME: raw,
      EXPECT_HOME: home,
      LUNA_REQUIRE_CLEAN_PROFILE: "1",
    };
    assert.equal(profiles(root, raw)[0], home);
    assert.equal(settings(env, file).home, home);
    saveSettings({ home: raw }, file);
    assert.equal(settings({}, file).home, home);
    assert.equal(run("doctor", "", env).status, 0);
    const repaired = run("setup", raw + "\ninherit\nn\n", {
      ...env,
      CODEX_HOME: root + "/stale/../gone",
    });
    assert.equal(repaired.status, 0, repaired.stderr);
    assert.match(repaired.stdout, /Environment variables override/);
    const marker = join(target, "AGENTS.md");
    writeFileSync(marker, "private marker");
    assert.match(run("doctor", "", env).stderr, /global instructions/);
    // A symlink loop makes stat fail even under privileged test accounts.
    rmSync(marker);
    symlinkSync(marker, marker);
    const blocked = run("doctor", "", env);
    assert.equal(blocked.status, 1);
    assert.match(blocked.stderr, /global instructions/);
    assert.doesNotMatch(blocked.stderr, /ELOOP|lev-test-/);
  },
);

test("profile choices require existing directories and configuration rejects unknown keys", (t) => {
  const { root, home, file, run } = fixture(t);
  assert.deepEqual(profiles(root, join(root, "missing")), [home]);
  if (process.platform === "win32")
    assert.equal(profiles(root, home.toUpperCase()).length, 1);
  saveSettings({}, file);
  for (const invalid of [
    { CODEX_HOME: home },
    { profile: home },
    { home: home + "\0" },
  ]) {
    writeFileSync(file, JSON.stringify(invalid));
    assert.throws(
      () => settings({}, file),
      /Run lev setup|existing absolute directory/,
    );
  }
  saveSettings({}, file);
  const check = run("doctor", "", { FAKE_CODEX: "null-account" });
  assert.match(check.stderr, /ChatGPT sign-in required/);
  assert.doesNotMatch(check.stderr, /TypeError/);
});

test(
  "POSIX discovery skips empty, relative and nonexecutable PATH entries",
  { skip: process.platform === "win32" },
  (t) => {
    const { root, home } = fixture(t);
    writeFileSync(join(home, "codex"), "", { mode: 0o644 });
    assert.throws(() => posixCodex(":.:bin:" + home), /not found/);
    assert.deepEqual(posixCodex(":bin:" + home + ":" + root), [
      join(root, "codex"),
      [],
    ]);
  },
);

test("version flags report Lev without requiring valid settings", (t) => {
  const { run } = fixture(t);
  const { version } = JSON.parse(readFileSync(join(cwd, "package.json")));
  for (const flag of ["--version", "-v"]) {
    const r = run(flag, "", { LUNA_MAX_WORKERS: "invalid" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), version);
  }
  assert.match(run("-h").stdout, /--version/);
});

function installShim(dir, target) {
  const relative = target + "/node_modules/@openai/codex/bin";
  const bin = join(dir, relative);
  mkdirSync(dir, { recursive: true });
  mkdirSync(bin, { recursive: true });
  const js = join(bin, "codex.js");
  const path = '"%~dp0\\' + relative.replaceAll("/", "\\") + '\\codex.js" %*';
  const script = [
    "@SETLOCAL",
    '@IF EXIST "%~dp0\\node.exe" (',
    '  "%~dp0\\node.exe"  ' + path,
    ") ELSE (",
    "  @SET PATHEXT=%PATHEXT:;.JS;=;%",
    "  node  " + path,
    ")",
    "",
  ].join("\r\n");
  writeFileSync(join(dir, "codex.cmd"), script);
  return { js, script };
}

test("Windows discovery resolves pnpm targets without invoking shims", async (t) => {
  const { root } = fixture(t);
  for (const target of [
    "global/5",
    "global/5/.pnpm/@openai+codex@0.179.0",
    "global/5/node_modules/.pnpm/@openai+codex@0.179.0",
    "../global/v11/" + "a".repeat(64),
  ]) {
    const dir = target.startsWith("../") ? join(root, "bin") : root;
    const { js, script } = installShim(dir, target);
    const shim = join(dir, "codex.cmd");
    const lookup = () => windowsCodex(dir, () => undefined);
    await assert.rejects(lookup(), /CLI not found/);
    writeFileSync(js, "");
    const unexpected = () => assert.fail("unexpected Desktop lookup");
    assert.deepEqual(await windowsCodex(dir + "//", unexpected), [
      process.execPath,
      [js],
    ]);
    if (target.startsWith("../")) {
      const other = join(root, "other");
      installShim(other, target);
      await assert.rejects(
        windowsCodex(other, () => undefined),
        /CLI not found/,
      );
    }
    for (const bad of [
      script.replaceAll("%*", "%* & echo bad"),
      script.replaceAll("global", "other/../global"),
      script + " ".repeat(65536),
    ]) {
      writeFileSync(shim, bad);
      await assert.rejects(lookup(), /CLI not found/);
    }
  }
});

test("Windows tracks native npm and pnpm workers even if the launcher exits early", {
  skip: !["x64", "arm64"].includes(process.arch),
}, async (t) => {
  const { root } = fixture(t);
  const platform = "codex-win32-" + process.arch;
  const target = (process.arch === "x64" ? "x86_64" : "aarch64") + "-pc-windows-msvc";
  for (const [layout, vendor, bin] of [
    ["npm", "node_modules/@openai/" + platform, "bin"],
    ["pnpm", "../" + platform, "bin"],
    ["legacy", ".", "codex"],
  ]) {
    const dir = join(root, layout);
    const js = layout === "pnpm" ? installShim(dir, "global/5").js
      : join(dir, "node_modules/@openai/codex/bin/codex.js");
    mkdirSync(join(js, ".."), { recursive: true });
    writeFileSync(js, "");
    const native = join(realpathSync.native(js), "../..", vendor, "vendor", target, bin);
    mkdirSync(native, { recursive: true });
    const exe = join(native, "codex.exe");
    writeFileSync(exe, "");
    assert.deepEqual(await windowsCodex(dir, () => assert.fail()), [exe, []]);
  }
});

test("codex.exe takes precedence over npm, then pnpm in the same directory", async (t) => {
  const { root } = fixture(t);
  const { js } = installShim(root, "global/5");
  writeFileSync(js, "");
  const npm = join(root, "node_modules/@openai/codex/bin");
  mkdirSync(npm, { recursive: true });
  const entry = join(npm, "codex.js");
  writeFileSync(entry, "");
  const unexpected = () => assert.fail("unexpected Desktop lookup");
  assert.deepEqual(await windowsCodex(root, unexpected), [
    process.execPath,
    [entry],
  ]);
  const exe = join(root, "codex.exe");
  writeFileSync(exe, "");
  assert.deepEqual(await windowsCodex(root, unexpected), [exe, []]);
});

test("Windows discovery prefers standalone and npm over Desktop", async (t) => {
  const { root } = fixture(t);
  const dir = join(root, "CLI folder");
  const bin = join(dir, "node_modules", "@openai", "codex", "bin");
  mkdirSync(bin, { recursive: true });
  const js = join(bin, "codex.js");
  writeFileSync(js, "");
  const unexpected = () => assert.fail("unexpected Desktop lookup");
  assert.deepEqual(await windowsCodex('"' + dir + '"', unexpected), [
    process.execPath,
    [js],
  ]);
  const exe = join(dir, "codex.exe");
  const other = join(root, "other");
  mkdirSync(join(other, "codex.exe"), { recursive: true });
  assert.deepEqual(
    await windowsCodex([other, dir].join(delimiter), unexpected),
    [process.execPath, [js]],
  );
  writeFileSync(exe, "");
  const first = join(root, "codex.exe");
  writeFileSync(first, "");
  assert.deepEqual(
    await windowsCodex([dir, root].join(delimiter), unexpected),
    [exe, []],
  );
  assert.deepEqual(
    await windowsCodex([root, dir].join(delimiter), unexpected),
    [first, []],
  );
});

test("Desktop requires the bundled executable inside an absolute package location", async (t) => {
  const { root } = fixture(t);
  const app = join(root, "Desktop package", "app");
  mkdirSync(join(app, "resources"), { recursive: true });
  writeFileSync(join(app, "Codex.exe"), "");
  const location = join(root, "Desktop package");
  for (const candidate of [
    undefined,
    "",
    "relative",
    location,
    location + "\nother",
  ])
    await assert.rejects(
      windowsCodex("", () => candidate),
      /Codex CLI not found/,
    );
  const exe = join(app, "resources", "codex.exe");
  writeFileSync(exe, "");
  await assert.rejects(
    windowsCodex("", () => location + "\n"),
    /Codex CLI not found/,
  );
  assert.deepEqual(await windowsCodex("", () => location), [
    exe,
    [],
    "Desktop",
  ]);
});

const windows = { skip: process.platform !== "win32" };

test(
  "rediscover a deleted pnpm script after an upgrade",
  windows,
  async (t) => {
    const { root } = fixture(t);
    const dir = join(root, "bin");
    const { codexCommand } = await import("../src/config.mjs?upgrade");
    const previous = process.env.PATH;
    try {
      process.env.PATH = dir;
      for (const hash of ["a", "b"]) {
        const { js } = installShim(dir, "../global/v11/" + hash.repeat(64));
        writeFileSync(js, "");
        assert.deepEqual(await codexCommand(), [process.execPath, [js]]);
        rmSync(js);
      }
    } finally {
      process.env.PATH = previous;
    }
  },
);

test(
  "Desktop query filters packages and sorts versions under constrained PowerShell",
  windows,
  () => {
    const base = {
      PackageFamilyName: "OpenAI.Codex_2p2nqsd0c76g0",
      SignatureKind: "Store",
      Status: "Ok",
      IsDevelopmentMode: false,
      Version: "30.0",
      InstallLocation: "bad",
    };
    const candidates = [
      { Version: "9.0", InstallLocation: "old" },
      { SignatureKind: "Developer" },
      { SignatureKind: "None" },
      { PackageFamilyName: "OpenAI.Codex_other" },
      { IsDevelopmentMode: true },
      { Status: "Disabled" },
      { InstallLocation: "" },
      { Version: "10.0", InstallLocation: "current" },
    ].map((entry) => ({ ...base, ...entry }));
    const script = [
      "$ExecutionContext.SessionState.LanguageMode = 'ConstrainedLanguage'",
      "function Get-AppxPackage { param($Name) ConvertFrom-Json '" +
        JSON.stringify(candidates) +
        "' | ForEach-Object { $_ } }",
      desktopQuery,
    ].join("; ");
    const ps = join(
      process.env.SystemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const result = spawnSync(
      ps,
      [
        "-NoProfile",
        "-NonInteractive",
        "-InputFormat",
        "None",
        "-Command",
        script,
      ],
      // Cold Windows runners can spend over 15 seconds starting PowerShell.
      { encoding: "utf8", timeout: 60000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "current");
  },
);

test(
  "Desktop discovery rejects relative roots and refreshes a vanished package",
  windows,
  (t) => {
    const { root } = fixture(t);
    const newer = join(root, "updated");
    mockDesktop(newer);
    const probe = String.raw`
    import { codexCommand, windowsCodex } from "./src/config.mjs";
    import assert from "node:assert/strict";
    import { join } from "node:path";
    import { unlinkSync } from "node:fs";
    import cp from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    const root = process.env.TEST_ROOT;
    const system = process.env.SystemRoot;
    const relative = root.slice(2);
    let calls = 0;
    cp.execFile = (file, args, opts, cb) =>
      cb(null, ++calls === 1 ? root : join(root, "updated"));
    syncBuiltinESMExports();
    process.env.PATH = relative + "\\app\\resources";
    await assert.rejects(windowsCodex(process.env.PATH, () => relative), /CLI not found/);
    delete process.env.SystemRoot;
    await assert.rejects(codexCommand(), /CLI not found/);
    process.env.SystemRoot = "\\Windows";
    await assert.rejects(codexCommand(), /CLI not found/);
    assert.equal(calls, 0);
    process.env.SystemRoot = system;
    const [old] = await codexCommand();
    assert.equal(old, join(root, "app", "resources", "codex.exe"));
    unlinkSync(old);
    const commands = await Promise.all([codexCommand(), codexCommand()]);
    assert.equal(calls, 2);
    assert.equal(commands[0][0], join(root, "updated", "app", "resources", "codex.exe"));
    assert.deepEqual(commands[0], commands[1]);
  `;
    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", probe],
      {
        cwd,
        env: { ...cleanEnv(), TEST_ROOT: root },
        encoding: "utf8",
        timeout: 9000,
      },
    );
    assert.equal(result.status, 0, result.stderr);
  },
);

test(
  "Desktop startup diagnostics and pinned login instructions",
  windows,
  (t) => {
    const { run, home } = fixture(t);
    const blocked = run("doctor", "", { FAKE_CODEX: "discovery-error" });
    assert.match(blocked.stderr, /could not check Codex Desktop/);
    assert.doesNotMatch(blocked.stderr, /private discovery failure/);
    const broken = run("doctor", "", { FAKE_CODEX: "broken-version" });
    assert.match(broken.stderr, /Update Codex Desktop/);
    assert.doesNotMatch(broken.stderr, /private|codex --version/);
    const pinned = run("doctor", "", { FAKE_CODEX: "out", CODEX_HOME: home });
    assert.match(pinned.stderr, /CODEX_HOME/);
    assert.doesNotMatch(pinned.stderr, /Desktop/);
  },
);

test("setup checks the selected profile, saves only preferences and prints a usable entry", (t) => {
  const { home, file, run, root } = fixture(t);
  mkdirSync(join(root, "other"));
  assert.deepEqual(profiles(root, ""), [home]);
  const r = run("setup", "2\npriority\ny\n", {
    EXPECT_HOME: home,
    OPENAI_TEST_MARKER: "private",
    T3CODE_TEST_MARKER: "private",
  });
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
  assert.match(check.stdout, /Worker limit  10/);
  if (process.platform === "win32") assert.match(check.stdout, /\(Desktop\)/);
  assert.deepEqual(
    settings({ CODEX_HOME: root, LUNA_SERVICE_TIER: "standard" }, file),
    { home: root, tier: "standard" },
  );
});

test("setup propagates a worker cap independently of the service tier", (t) => {
  const { run } = fixture(t);
  const result = run("setup", "1\nstandard\ny\n", {
    LUNA_MAX_WORKERS: "turbo",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Worker limit  30/);
  const entry = JSON.parse(result.stdout.slice(result.stdout.indexOf("{")));
  assert.deepEqual(entry.mcpServers.lev.env, {
    LUNA_SERVICE_TIER: "standard",
    LUNA_MAX_WORKERS: "30",
  });
  assert.match(
    run("doctor", "", { LUNA_MAX_WORKERS: "maximum" }).stdout,
    /Worker limit  50/,
  );
  assert.match(
    run("doctor", "", { LUNA_MAX_WORKERS: "sustained" }).stdout,
    /Worker limit  16/,
  );
});

test("invalid worker settings leave help usable and diagnostics private", (t) => {
  const { run } = fixture(t);
  const env = { LUNA_MAX_WORKERS: "private-value" };
  const help = run("--help", "", env);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /lev setup/);
  assert.equal(help.stderr, "");
  for (const result of [
    ...["serve", "doctor", "setup"].map((command) => run(command, "", env)),
    ...[
      ["src/lev.mjs"],
      ["luna.mjs"],
      ["benchmarks/run.mjs", "examples/questions.json"],
    ].map((args) =>
      spawnSync(process.execPath, args, {
        cwd,
        input: "",
        encoding: "utf8",
        env: { ...cleanEnv(), ...env },
      }),
    ),
  ]) {
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(
      result.stderr.trim(),
      /^(Lev|Benchmark failed): Set LUNA_MAX_WORKERS [a-z0-9, .]+$/,
    );
  }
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
  const inherited = run("setup", "\ninherit\ny\n");
  assert.equal(inherited.status, 0, inherited.stderr);
  const config = JSON.parse(
    inherited.stdout.slice(inherited.stdout.indexOf("{")),
  );
  assert.ok(!Object.hasOwn(config.mcpServers.lev, "env"));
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
    assert.doesNotMatch(r.stderr, /private discovery failure/);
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
  assert.equal(
    result.content[0].text.includes("Desktop"),
    process.platform === "win32",
  );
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
