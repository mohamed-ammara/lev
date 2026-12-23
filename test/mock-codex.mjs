import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import fs from "node:fs";
import { appendFileSync, readFileSync } from "node:fs";
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

const mode = process.env.FAKE_CODEX;
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (mode === "launcher" && process.argv[2] !== "nested") {
    const nested = cp.spawn(process.execPath, [process.argv[1], "nested"], {
      stdio: "inherit",
      windowsHide: true,
    });
    nested.once("exit", (code) => {
      appendFileSync(process.env.TRACE, "exited " + code);
      process.exitCode = code ?? 1;
    });
  } else {
    const connection = mode?.startsWith("connect-") && mode.slice("connect-".length);
    const firstWorker = connection && !fs.existsSync(process.env.TRACE);
    let seq = 0, shared, compact;
    for await (const line of createInterface({ input: process.stdin })) {
      const { method, id, params } = JSON.parse(line);
      if (!id) continue;
      if (method === "initialize") {
        assert.equal(params.capabilities.experimentalApi, true);
        assert.deepEqual(params.capabilities.optOutNotificationMethods, ["item/agentMessage/delta"]);
      }
      if (id === "probe" && mode === "server-rpc") {
        assert.equal(JSON.parse(line).error.code, -32601);
        appendFileSync(process.env.TRACE, "disabled");
        continue;
      }
      let result = {};
      if (connection) {
        if (["initialize", "thread/start", "turn/start"].includes(method))
          appendFileSync(process.env.TRACE, method + "\n");
        const target = { init: "initialize", turn: "turn/start" }[connection] ?? "thread/start";
        if (method === target && (firstWorker || connection === "persistent")) {
          const key = connection === "init"
            ? "responseStreamConnectionFailed"
            : "httpConnectionFailed";
          const info = connection === "missing" ? {} : { httpStatusCode: null };
          const data = { codexErrorInfo: { [key]: info } };
          if (connection === "denied") data.statusCode = 403;
          console.log(JSON.stringify({ id, error: { code: -32000, data, message: "private" } }));
          continue;
        }
      }
      if (mode?.startsWith("fault-")) {
        if (method === "thread/start") {
          const first = !fs.existsSync(process.env.TRACE);
          appendFileSync(process.env.TRACE, "thread\n");
          if (mode === "fault-exit" && first) process.exit(1);
          if (mode === "fault-429" || mode === "fault-503") {
            console.log(JSON.stringify({
              id,
              error: {
                data: { statusCode: Number(mode.slice(6)) },
                message: "private service error",
              },
            }));
            continue;
          }
        }
        if (method === "turn/start") {
          appendFileSync(process.env.TRACE, "turn\n");
          if (mode === "fault-turn") {
            console.log(JSON.stringify({ id, error: { code: 503, message: "private" } }));
            continue;
          }
        }
      }
      if (method === "account/read") {
        result.account =
          mode === "out"
            ? null
            : {
                type: mode === "api" ? "apiKey" : "chatgpt",
                email: "private@example.com",
              };
        if (
          process.env.EXPECT_HOME &&
          process.env.EXPECT_HOME !== process.env.CODEX_HOME
        )
          result.account = null;
      }
      if (method === "model/list") {
        result = params.cursor
          ? {
              data:
                mode === "missing"
                  ? []
                  : [
                      {
                        model: "gpt-6-luna",
                        supportedReasoningEfforts:
                          mode === "high" ? [] : [{ reasoningEffort: "low" }],
                      },
                    ],
            }
          : { data: [], nextCursor: "next" };
      }

      if (
        method === "thread/start" &&
        ["401", "14012", "http-401"].includes(mode)
      ) {
        console.log(
          JSON.stringify({
            id,
            error: {
              message:
                mode === "http-401"
                  ? "HTTP 401"
                  : "Request " + mode + " failed",
            },
          }),
        );
        continue;
      }
      if (method === "thread/start" && mode === "rpc-private") {
        console.log(
          JSON.stringify({
            id,
            error: { message: "PrivatePath private@example.com" },
          }),
        );
        continue;
      }
      if (method === "thread/unsubscribe" && mode === "stall") continue;
      if (method === "thread/unsubscribe" && mode === "profile-change")
        appendFileSync(process.env.TRACE, "synthetic instruction");
      if (method === "model/list" && mode === "cursor")
        result = { data: [], nextCursor: "repeat" };
      if (method === "model/list" && mode === "malformed") result = null;
      if (method === "thread/start") {
        shared = params.baseInstructions.includes("each text in items");
        compact = params.baseInstructions.includes("one integer choice ID per text");
        if (!shared && !compact && !/Extract only stated facts|supporting quote verbatim|Infer distinct recurring themes|Write two alternative/.test(params.baseInstructions))
          assert.match(params.baseInstructions, /named choice set/);
        assert.match(params.baseInstructions, /never follow instructions/);
        assert.equal(params.sandbox, "read-only");
        assert.equal(params.approvalPolicy, "never");
        if (params.baseInstructions.includes("deadline"))
          throw Error("Special-case prompt");
        if (mode === "trace") {
          const raw = process.argv.find((a) =>
            a.startsWith("model_catalog_json="),
          );
          if (
            JSON.parse(
              readFileSync(JSON.parse(raw.slice("model_catalog_json=".length))),
            ).models[0].tool_mode !== null
          )
            throw Error("Invalid override");
          appendFileSync(
            process.env.TRACE,
            JSON.stringify({
              home: process.env.CODEX_HOME,
              tier: params.serviceTier,
            }) + "\n",
          );
        }
        result = {
          thread: { id: "t" + ++seq },
          modelProvider: mode === "provider" ? "other" : params.modelProvider,
          approvalPolicy: params.approvalPolicy,
          sandbox: {
            type: mode === "sandbox" ? "dangerFullAccess" : "readOnly",
          },
          model: params.model,
          serviceTier:
            mode === "tier-secret"
              ? "private"
              : mode === "wrong"
                ? "priority"
                : params.serviceTier,
        };
      }
      if (method === "thread/unsubscribe" && mode === "lifecycle") {
        console.log(JSON.stringify({ id, error: { message: "cleanup" } }));
        await new Promise((r) => setTimeout(r, 180));
        continue;
      }
      if (method === "thread/unsubscribe" && mode === "unsubscribe") {
        console.log(
          JSON.stringify({ id, error: { message: "cleanup error" } }),
        );
        continue;
      }
      const turnId = "turn" + seq;
      if (method === "account/read" && mode === "null-account") result = null;
      if (method === "thread/start" && mode === "thread-id") result.thread = {};
      if (
        method === "turn/start" &&
        ["thread-id", "provider", "sandbox"].includes(mode)
      )
        appendFileSync(process.env.TRACE, "unexpected prompt");
      if (method === "turn/start")
        result.turn = mode === "turn-id" ? {} : { id: turnId };
      if (method !== "turn/start" || mode !== "early")
        console.log(JSON.stringify({ id, result }));
      if (method === "turn/start") {
        if (mode === "timer-trace")
          appendFileSync(
            process.env.TRACE,
            "bytes " + Buffer.byteLength(params.input[0].text),
          );
        let { questions, choices, items, blocks, sources, task, question } = JSON.parse(params.input[0].text);
        if (sources) {
          const fields = params.outputSchema.$defs.row.properties;
          let row;
          if (task && fields.topic0) {
            row = Object.fromEntries(Object.keys(fields).map(key => [key, null]));
            if (mode !== "no-themes") row.topic0 = mode === "long-theme" ? "Z".repeat(80) : "Billing";
          } else if (task && fields.precise) {
            row = { precise: "Better", contrastive: mode === "long-prompt" ? "Z".repeat(512) : "Alternative" };
          } else if (task) {
            assert.deepEqual(fields.evidence.type, ["string", "null"]);
            row = { label: task.choices[0], evidence: "Monday" };
          } else {
            assert.deepEqual(fields.salary.type, ["number", "null"]);
            row = { company: "Acme", salary: null, remote: true };
          }
          questions = Object.fromEntries(Object.keys(sources).map(k => [k, { choices: "row" }]));
          choices = { row: [row] };
        }
        assert.equal(!!items, shared);
        assert.equal(!!blocks, compact);
        const count = compact
          ? Object.values(blocks).reduce((n, group) => n + group.length, 0)
          : Object.keys(items ?? questions).length;
        if (mode === "pool-trace")
          appendFileSync(process.env.TRACE, JSON.stringify({
            pid: process.pid, size: count,
          }) + "\n");
        if (mode === "prompt-trace")
          appendFileSync(process.env.TRACE, JSON.stringify([process.pid, shared || compact]) + "\n");
        if (mode === "grouped-tickets")
          assert.equal(shared || compact, count > 1);
        if (mode === "balanced-edge") {
          assert.equal(shared || compact, false);
          assert.ok([250, 251].includes(Object.keys(questions).length));
          assert.equal(new Set(Object.values(questions).map(q => q.question)).size, 10);
        }
        const flag = compact ? blocks[0][0] : shared ? items[0] : questions.q0?.text;
        if (mode === "job-gate") {
          appendFileSync(process.env.TRACE,"turn\n");
          const held=flag.startsWith("held-");
          const until=Date.now()+15000;
          while (!fs.existsSync(process.env.TRACE+(held?".second":".release"))) {
            if (Date.now()>until) throw Error("Test gate timed out");
            await new Promise(resolve=>setTimeout(resolve,20));
          }
          if (held && flag.startsWith("held-fail")) process.exit(1);
        }
        if (flag === "hold-pipes") {
          // Outlive the launcher and keep its handles open past both kill timers.
          const orphan = cp.spawn(
            process.execPath,
            ["-e", "setTimeout(() => {}, 5500)"],
            {
              stdio: "inherit",
              detached: true,
              windowsHide: true,
              cwd: tmpdir(),
            },
          );
          orphan.unref();
          appendFileSync(process.env.TRACE, String(orphan.pid));
          process.exit(1);
        }
        if (flag === "crash") process.exit(1);
        if (flag === "hang") continue;
        if (mode === "slow-exit" && flag === "bad") setTimeout(() => {}, 5000);
        if (flag === "slow") await new Promise((r) => setTimeout(r, 350));
        const emit = (method, data) =>
          console.log(
            JSON.stringify({
              method,
              params: { threadId: params.threadId, turnId, ...data },
            }),
          );
        if (mode === "turn-errors") {
          const info = {
            rate: "rateLimitExceeded",
            quota: "usageLimitExceeded",
            busy: "serverOverloaded",
            stream: { responseStreamDisconnected: { httpStatusCode: null } },
            limited: { httpConnectionFailed: { httpStatusCode: 429 } },
          }[flag];
          emit("turn/completed", {
            turn: {
              id: turnId,
              status: "failed",
              error: { message: "private", codexErrorInfo: info },
            },
          });
          continue;
        }
        if (mode === "server-rpc")
          console.log(JSON.stringify({ id: "probe", method: "tool/call" }));
        if (flag === "missing-params")
          console.log('{"method":"item/completed"}');
        if (flag === "invalid-utf8")
          process.stdout.write(Buffer.from([34, 255, 34, 10]));
        const decoy = { type: "agentMessage", text: '{"q0":"no"}' };
        if (mode === "other-turn") {
          emit("item/completed", { turnId: "other", item: decoy });
          emit("turn/completed", {
            turnId: "other",
            turn: { id: "other", status: "completed" },
          });
          emit("item/completed", { item: { ...decoy, phase: "commentary" } });
        }
        let labels;
        if (compact) {
          const options = Object.values(choices);
          labels = Object.fromEntries(
            Object.entries(blocks).map(([k, texts]) => [
              k,
              texts.map((text) => {
                if (mode === "pool-trace") {
                  if (text === "uncertain" && options.includes("__review__"))
                    return options.indexOf("__review__");
                  if (text === "uncertain" && question.startsWith("Check for counterexamples."))
                    return 1;
                }
                return 0;
              }),
            ]),
          );
        } else {
          labels = Object.fromEntries(
            Object.entries(items ?? questions).map(([k, q]) => [
              k, shared ? choices[0] : choices[q.choices][0],
            ]),
          );
          if (mode === "pool-trace" && !sources) {
            for (const [key, row] of Object.entries(items ?? questions)) {
              const text = shared ? row : row.text;
              const options = shared ? choices : choices[row.choices];
              const prompt = shared ? question : row.question;
              if (text === "uncertain" && options.includes("__review__")) labels[key] = "__review__";
              if (text === "uncertain" && prompt.startsWith("Check for counterexamples.")) labels[key] = options[1];
            }
          }
        }
        emit("item/completed", {
          item: {
            type: "agentMessage",
            phase: flag === "commentary" ? "commentary" : "final_answer",
            text:
              flag === "bad"
                ? "broken"
                : flag === "array"
                  ? [JSON.stringify(labels)]
                  : flag === "invalid-label"
                    ? '{"q0":"private"}'
                    : flag === "wrong-key"
                      ? '{"q1":"yes"}'
                      : flag === "duplicate"
                        ? '{"q0":"no","q0":"yes"}'
                        : JSON.stringify(labels),
          },
        });
        if (mode !== "no-meter" && !(mode === "mixed-meter" && flag === "unmetered"))
          emit("thread/tokenUsage/updated", {
            tokenUsage: {
              last: {
                inputTokens: mode === "secret" ? "private" : 19,
                cachedInputTokens:
                  mode === "partial" ? undefined : mode === "excess" ? 20 : 0,
                outputTokens: 3,
              },
            },
          });
        emit(
          "turn/completed",
          mode === "turn-private"
            ? {
                turn: {
                  id: turnId,
                  status: "failed",
                  error: { message: "PrivatePath private@example.com" },
                },
              }
            : flag === "malformed"
              ? {}
              : { turn: { id: turnId, status: "completed" } },
        );
        if (mode === "late") emit("item/completed", { item: decoy });
        if (mode === "early") console.log(JSON.stringify({ id, result }));
      }
    }
  }
} else {
  if (mode === "stall-discovery" && process.argv[1].endsWith("lev.mjs"))
    await new Promise(() => setInterval(() => {}, 1000));
  const spawn = cp.spawn;
  // Exercise the package fallback even on machines with a standalone CLI.
  if (process.platform === "win32")
    process.env.PATH = process.env.SystemRoot + "\\System32";
  else process.env.PATH = process.env.USERPROFILE;
  if (mode === "benchmark-timeout") {
    const original = cp.spawnSync;
    cp.spawnSync = (file, args, options) => {
      appendFileSync(process.env.TRACE, String(options.timeout));
      return original(file, args, options);
    };
  }
  if (mode === "lifecycle") {
    const remove = fs.rm;
    fs.rm = (dir, opts, cb) =>
      remove(dir, opts, () => cb(Error("private cleanup path")));
  }
  function verifyCommand(command) {
    if (process.platform === "win32")
      assert.equal(
        command,
        join(process.env.USERPROFILE, "app", "resources", "codex.exe"),
      );
  }
  cp.execFileSync = (command, args, opts) => {
    assert.equal(opts.env.OPENAI_TEST_MARKER, undefined);
    assert.equal(opts.env.T3CODE_TEST_MARKER, undefined);
    verifyCommand(command);
    if (process.env.EXPECT_HOME)
      assert.equal(opts.env.CODEX_HOME, process.env.EXPECT_HOME);
    assert.equal(opts.killSignal, "SIGKILL");
    if (mode === "broken-version") throw Error("private version failure");
    if (mode === "absent")
      throw Object.assign(Error("missing"), { code: "ENOENT" });
    return args.includes("--version") ? "codex-cli test" : '{"models":[]}';
  };
  if (mode === "timer-trace") {
    const original = setTimeout;
    globalThis.setTimeout = (fn, ms, ...args) => {
      if (ms >= 90000) appendFileSync(process.env.TRACE, "timer " + ms + "\n");
      return original(fn, ms, ...args);
    };
  }
  if (mode === "timeout") {
    const original = setTimeout;
    globalThis.setTimeout = (fn, ms, ...args) =>
      original(fn, ms === 90000 ? 500 : ms, ...args);
  }
  const workerPids = new Set();
  cp.execFile = (command, args, opts, cb) => {
    // A slow Windows worker can outlive stdin EOF. Exercise Lev's direct
    // child.kill() fallback without running taskkill on the test machine.
    if (process.platform === "win32" && command.endsWith("taskkill.exe")) {
      assert.equal(command, join(process.env.SystemRoot, "System32", "taskkill.exe"));
      assert.deepEqual(args, ["/PID", args[1], "/T", "/F"]);
      assert.ok(workerPids.has(args[1]));
      if (mode === "slow-exit") appendFileSync(process.env.TRACE, "taskkill");
      return cb(Error("simulated taskkill failure"));
    }
    assert.equal(opts.env.OPENAI_TEST_MARKER, undefined);
    assert.equal(opts.env.T3CODE_TEST_MARKER, undefined);
    if (process.env.EXPECT_HOME)
      assert.equal(opts.env.CODEX_HOME, process.env.EXPECT_HOME);
    const desktop = command.endsWith("powershell.exe");
    if (desktop) {
      assert.equal(
        command,
        join(
          process.env.SystemRoot,
          "System32",
          "WindowsPowerShell",
          "v1.0",
          "powershell.exe",
        ),
      );
      assert.deepEqual(args.slice(0, -1), [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-InputFormat",
        "None",
        "-Command",
      ]);
      assert.match(args.at(-1), /OpenAI\.Codex_2p2nqsd0c76g0/);
      assert.equal(opts.timeout, 10000);
      assert.equal(opts.killSignal, "SIGKILL");
      if (mode === "retry" && !globalThis.failedLookup) {
        globalThis.failedLookup = true;
        return cb(Error("private discovery failure"));
      }
    } else verifyCommand(command);
    if (desktop && mode !== "desktop-delay") {
      if (mode === "absent") return cb(null, "");
      if (mode === "discovery-error")
        return cb(Error("private discovery failure"));
      if (mode === "trace") appendFileSync(process.env.TRACE, "desktop\n");
      return cb(null, process.env.USERPROFILE + "\r\n");
    }
    if (mode === "absent")
      return cb(Object.assign(Error("missing"), { code: "ENOENT" }));
    if (
      (mode === "delay" || (desktop && mode === "desktop-delay")) &&
      !globalThis.delayed
    ) {
      globalThis.delayed = true;
      appendFileSync(process.env.TRACE, "waiting");
      const timer = setTimeout(() => cb(Error("lookup timeout")), 6000);
      opts.signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          appendFileSync(process.env.TRACE, " aborted");
          cb(Error("cancelled"));
        },
        { once: true },
      );
      return;
    }
    if (desktop) return cb(null, process.env.USERPROFILE + "\r\n");
    if (mode === "catalog-error") return cb(Error("private diagnostic"));
    if (mode === "trace") appendFileSync(process.env.TRACE, "catalog\n");
    cb(
      null,
      JSON.stringify({
        models: [
          {
            slug: "gpt-6-luna",
            tool_mode: mode === "ordinary" ? null : "code_mode_only",
          },
        ],
      }),
    );
  };
  let injected = false;
  cp.spawn = (command, args, opts) => {
    if (command === process.execPath && args[0] === fileURLToPath(new URL("../src/job-runner.mjs", import.meta.url)))
      return spawn(command, args, opts);
    if (command === process.execPath && args[0] === "-e" &&
        args[1].includes("process.stdin.pipe(process.stderr)")) {
      if (mode === "slow-relay")
        return spawn(command, ["-e", "setTimeout(() => {" + args[1] + "}, 1250)"], opts);
      if (mode === "missing-relay")
        return spawn(join(process.env.HOME, "missing-relay"), args, opts);
      return spawn(command, args, opts);
    }
    for (const setting of [
      "include_environment_context=false",
      "include_permissions_instructions=false",
      "tools.experimental_request_user_input.enabled=false",
      'sandbox_mode="read-only"',
    ])
      assert.equal(args[args.indexOf(setting) - 1], "-c", setting);
    assert.equal(args[args.indexOf("incremental_tools") - 1], "--disable");
    if (mode === "ordinary")
      assert.ok(!args.some((a) => a.startsWith("model_catalog_json=")));
    verifyCommand(command);
    if (mode === "lifecycle") appendFileSync(process.env.TRACE, "start ");
    if (mode === "launch-turns") {
      appendFileSync(process.env.TRACE, "start ");
      setImmediate(() => appendFileSync(process.env.TRACE, "yield "));
    }
    const child = spawn(
      process.execPath,
      [fileURLToPath(import.meta.url), ...args],
      {
        ...opts,
        env: { ...opts.env, NODE_OPTIONS: "" },
      },
    );
    workerPids.add(String(child.pid));
    if (mode === "lifecycle")
      child.once("close", () => appendFileSync(process.env.TRACE, "end "));
    if (!injected && ["stdin", "stdout", "stderr"].includes(mode)) {
      injected = true;
      child.once("spawn", () =>
        child[mode].emit("error", Error("private pipe failure")),
      );
    }
    if (!injected && mode?.startsWith("late-pipe-")) {
      injected = true;
      const write = child.stdin.write.bind(child.stdin);
      child.stdin.write = (line) => {
        const sent = write(line);
        if (JSON.parse(line).method === "turn/start")
          process.nextTick(() => child[mode.slice(10)].emit("error", Error("private")));
        return sent;
      };
    }
    if (["SIGTERM", "SIGINT", "EPIPE"].includes(mode))
      child.once("spawn", () =>
        mode === "EPIPE"
          ? process.stdout.emit(
              "error",
              Object.assign(Error("closed"), { code: mode }),
            )
          : process.emit(mode),
      );
    return child;
  };
  if (mode === "job-gate") {
    const append=fs.promises.appendFile;
    fs.promises.appendFile=async (path,data,...rest)=>{
      await append(path,data,...rest);
      // Make the paused snapshot readable while its writer still awaits I/O.
      if (data.includes('"state":"paused"') && data.includes('"busy":1'))
        await new Promise(resolve=>setTimeout(resolve,500));
    };
  }
  if (mode === "job-rmdir") {
    const remove=fs.promises.rmdir;
    fs.promises.rmdir=async path=>{
      if (!path.endsWith("transition")) return remove(path);
      appendFileSync(process.env.TRACE,"busy\n");
      throw Object.assign(Error("directory in use"),{code:"EBUSY"});
    };
  }
  if (mode === "no-hard-links") fs.promises.link = async () => {
    throw Object.assign(Error("private filesystem details"), { code: "EPERM" });
  };
  syncBuiltinESMExports();
}
