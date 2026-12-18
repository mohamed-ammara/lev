import assert from "node:assert/strict";
import { join } from "node:path";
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
    let seq = 0;
    for await (const line of createInterface({ input: process.stdin })) {
      const { method, id, params } = JSON.parse(line);
      if (!id) continue;
      let result = {};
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

      if (method === "thread/start" && ["401", "14012"].includes(mode)) {
        console.log(
          JSON.stringify({
            id,
            error: { message: "Request " + mode + " failed" },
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
      if (method === "model/list" && mode === "cursor")
        result = { data: [], nextCursor: "repeat" };
      if (method === "model/list" && mode === "malformed") result = null;
      if (method === "thread/start") {
        if (params.baseInstructions.includes("deadline"))
          throw Error("Special-case prompt");
        if (mode === "trace") {
          const raw = process.argv.find((a) =>
            a.startsWith("model_catalog_json="),
          );
          if (
            JSON.parse(readFileSync(JSON.parse(raw.split("=")[1]))).models[0]
              .tool_mode !== null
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
          model: params.model,
          serviceTier: mode === "wrong" ? "priority" : params.serviceTier,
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
      console.log(JSON.stringify({ id, result }));
      if (method === "turn/start") {
        if (mode === "timer-trace")
          appendFileSync(process.env.TRACE, "bytes " + Buffer.byteLength(params.input[0].text));
        const { questions, choices } = JSON.parse(params.input[0].text);
        const flag = questions.q0.text;
        if (flag === "crash") process.exit(1);
        if (flag === "hang") continue;
        if (flag === "slow") await new Promise((r) => setTimeout(r, 350));
        const emit = (method, data) =>
          console.log(
            JSON.stringify({
              method,
              params: { threadId: params.threadId, ...data },
            }),
          );
        console.log("null");
        emit("item/completed", {});
        if (mode !== "no-meter") emit("thread/tokenUsage/updated", {});
        const labels = Object.fromEntries(
          Object.entries(questions).map(([k, q]) => [k, choices[q.choices][0]]),
        );
        emit("item/completed", {
          item: {
            type: "agentMessage",
            text: flag === "bad" ? "broken" : JSON.stringify(labels),
          },
        });
        if (mode !== "no-meter")
          emit("thread/tokenUsage/updated", {
            tokenUsage: {
              last: {
                inputTokens: 19,
                cachedInputTokens: mode === "partial" ? undefined : 0,
                outputTokens: 3,
              },
            },
          });
        emit(
          "turn/completed",
          mode === "turn-private"
            ? {
                turn: {
                  status: "failed",
                  error: { message: "PrivatePath private@example.com" },
                },
              }
            : flag === "malformed"
              ? {}
              : { turn: { status: "completed" } },
        );
      }
    }
  }
} else {
  const spawn = cp.spawn;
  // Exercise the package fallback even on machines with a standalone CLI.
  if (process.platform === "win32")
    process.env.PATH = process.env.SystemRoot + "\\System32";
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
  cp.execFileSync = (command, args) => {
    verifyCommand(command);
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
  cp.execFile = (command, args, opts, cb) => {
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
        models: [{ slug: "gpt-6-luna", tool_mode: "code_mode_only" }],
      }),
    );
  };
  cp.spawn = (command, args, opts) => {
    verifyCommand(command);
    if (mode === "lifecycle") appendFileSync(process.env.TRACE, "start ");
    const child = spawn(
      process.execPath,
      [fileURLToPath(import.meta.url), ...args],
      {
        ...opts,
        env: { ...opts.env, NODE_OPTIONS: "" },
      },
    );
    if (mode === "lifecycle")
      child.once("close", () => appendFileSync(process.env.TRACE, "end "));
    return child;
  };
  syncBuiltinESMExports();
}
