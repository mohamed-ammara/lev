import { cachedWorker } from "./result-cache.mjs";
import { batchFormat } from "./batch-format.mjs";
import { logRecord } from "./meter.mjs";
import { spawn, execFile } from "node:child_process";
import { frames, MAX_FRAME } from "./limits.mjs";
import { mkdtempSync, writeFileSync, rm } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  model,
  meteringEnabled,
  checkProfile,
  environment,
  authenticationFailure,
  codexCommand,
  settings,
  diagnosticError,
  loginError,
} from "./config.mjs";
import { version } from "./version.mjs";

// Scale from 90s to 180s over 25–100 items or 8–128 KiB of encoded input.
// Keep the existing 600ms per item allowance for the largest batches.
export function batchTimeout(count, bytes) {
  const byCount = (count - 25) * 1200;
  const byBytes = Math.ceil(((bytes - 8192) * 90000) / 122880);
  const extra = Math.min(90000, Math.max(0, byCount, byBytes));
  return Math.max(90000 + extra, count * 600);
}

// Workers share the in-flight lookup. Never edit the user's installed catalog.
let catalog;
async function lookup([command, prefix], home, signal) {
  signal?.throwIfAborted();
  const key = JSON.stringify([command, prefix, home]);
  if (catalog?.key !== key) {
    const pending = new Promise((accept, reject) => {
      execFile(
        command,
        [...prefix, "debug", "models", "--bundled"],
        {
          cwd: resolve(tmpdir()),
          signal,
          killSignal: "SIGKILL",
          env: environment(home),
          windowsHide: true,
          maxBuffer: 16000000,
          timeout: 10000,
        },
        (err, out) => {
          if (err) return reject(err);
          try {
            const info = JSON.parse(out).models.find((m) => m.slug === model);
            accept(
              info?.tool_mode === "code_mode_only"
                ? JSON.stringify({
                    models: [
                      {
                        ...info,
                        tool_mode: null,
                        experimental_supported_tools: [],
                        apply_patch_tool_type: null,
                      },
                    ],
                  })
                : null,
            );
          } catch {
            reject(Error("Invalid Codex model catalog"));
          }
        },
      );
    });
    catalog = { key, pending };
  }
  const entry = catalog;
  try {
    return await entry.pending;
  } catch (e) {
    if (entry === catalog) catalog = undefined;
    if (e.code === "ENOENT") throw e;
    throw Error(
      "Cannot load the bundled model catalog. Update the Codex installation and rerun lev doctor.",
    );
  }
}

function cleanup(dir) {
  rm(dir, { recursive: true, force: true, maxRetries: 5 }, (err) => {
    if (err) logRecord("Lev could not remove a temporary workspace.");
  });
}

class TransientFailure extends Error {}

function upstream(error) {
  const info = error?.codexErrorInfo ?? error?.data?.codexErrorInfo;
  const status =
    info?.httpConnectionFailed?.httpStatusCode ??
    info?.responseStreamConnectionFailed?.httpStatusCode ??
    info?.responseStreamDisconnected?.httpStatusCode ??
    info?.responseTooManyFailedAttempts?.httpStatusCode ??
    error?.data?.statusCode ??
    error?.code;
  if (
    info === "unauthorized" ||
    status === 401 ||
    error?.code === 401 ||
    authenticationFailure(error?.message)
  )
    return loginError();
  if (info === "usageLimitExceeded")
    return Error("Codex usage limit reached. Check your plan and limits.");
  if (info === "rateLimitExceeded" || status === 429)
    return Error("Codex rate limit reached. Try again later.");
  if (info === "serverOverloaded" || [502, 503, 504].includes(status))
    return new TransientFailure("Codex service temporarily unavailable.");
  // A negative JSON-RPC code can accompany a connection failure with
  // no HTTP response. Only run() can allow a pre-submission retry.
  if (
    (status == null || (Number.isInteger(status) && status < 0)) &&
    (info?.httpConnectionFailed?.httpStatusCode === null ||
      info?.responseStreamConnectionFailed?.httpStatusCode === null)
  )
    return new TransientFailure("Codex connection failed.");
  if (
    info?.responseStreamDisconnected ||
    info?.responseStreamConnectionFailed ||
    info?.httpConnectionFailed ||
    info?.responseTooManyFailedAttempts
  )
    return Error("Codex connection failed.");
  return Error("Codex request failed. Check access and run lev doctor.");
}

function validId(id) {
  return typeof id === "string" && id.trim().length > 0;
}

// Reject ambiguous telemetry rather than logging untrusted upstream values.
function meterUsage(usage, result, meter, failed) {
  const tier = result.serviceTier ?? null;
  if (
    !usage ||
    ![null, "default", "standard", "priority", "flex"].includes(tier)
  )
    return;
  const { inputTokens, cachedInputTokens, outputTokens } = usage;
  if (
    ![inputTokens, cachedInputTokens, outputTokens].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    cachedInputTokens > inputTokens
  )
    return;
  meter?.({
    inputTokens,
    cachedInputTokens,
    outputTokens,
    model,
    tier,
    effort: "low",
    ...(failed && { failed: true }),
  });
  if (meteringEnabled())
    logRecord({
      input_tokens: inputTokens,
      cached_input_tokens: cachedInputTokens,
      output_tokens: outputTokens,
      service_tier: tier,
      ...(failed && { failed: true }),
    });
}

// A launcher can exit before descendants release their inherited pipes.
function retire(child, finish) {
  child.stdin.end();
  const windows = process.platform === "win32";
  function terminate(signal) {
    if (!child.pid) return;
    if (!windows) {
      try {
        process.kill(-child.pid, signal);
      } catch {
        /* group already gone */
      }
    } else if (child.exitCode === null && child.signalCode === null) {
      if (
        signal === "SIGTERM" &&
        /^[a-z]:[\\/]/i.test(process.env.SystemRoot ?? "")
      ) {
        execFile(
          join(process.env.SystemRoot, "System32", "taskkill.exe"),
          ["/PID", String(child.pid), "/T", "/F"],
          { windowsHide: true, timeout: 800, env: environment() },
          (err) => {
            if (err) child.kill();
          },
        );
      } else child.kill(signal);
    }
  }
  const timers = [
    setTimeout(() => terminate("SIGTERM"), 500),
    setTimeout(() => terminate("SIGKILL"), 1500),
    setTimeout(() => {
      for (const pipe of child.stdio) pipe?.destroy();
      child.unref();
      finish();
    }, 2000),
  ];
  return () => timers.forEach(clearTimeout);
}

async function waitForClose(closing, signal) {
  if (!signal) return closing;
  signal.throwIfAborted();
  const aborted = Promise.withResolvers();
  const cancel = () => aborted.reject(signal.reason);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    await Promise.race([closing, aborted.promise]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

function start([command, prefix], onClose, { home, tier }, override) {
  const dir = mkdtempSync(resolve(tmpdir(), "lev-"));
  const env = environment(home);
  const args = ["app-server", "--listen", "stdio://"];
  const config = {
    model,
    model_provider: "openai",
    notify: [],

    model_reasoning_effort: "low",
    project_doc_max_bytes: 0,
    include_environment_context: false,
    include_permissions_instructions: false,
    "tools.experimental_request_user_input.enabled": false,
    web_search: "disabled",
    approval_policy: "never",
    sandbox_mode: "read-only",
    "skills.bundled.enabled": false,
    "skills.include_instructions": false,
    "agents.enabled": false,
  };
  try {
    if (override) {
      const file = join(dir, "models.json");
      config.model_catalog_json =
        process.platform === "win32" ? file.replaceAll("\\", "/") : file;
      writeFileSync(file, override);
    }
    for (const [key, value] of Object.entries(config))
      args.push("-c", key + "=" + JSON.stringify(value));
    args.push("-c", "mcp_servers={}", "--enable", "skip_host_skill_discovery");
    for (const flag of [
      "apps",
      "plugins",
      "shell_tool",
      "unified_exec",
      "goals",
      "multi_agent",
      "image_generation",
      "view_image",
      "sleep_tool",
      "tool_suggest",
      "hooks",
      "incremental_tools",
    ])
      args.push("--disable", flag);
    const child = spawn(command, [...prefix, ...args], {
      cwd: dir,
      env,
      windowsHide: true,
      stdio: "pipe",
      detached: process.platform !== "win32",
    });
    const exited = Promise.withResolvers();
    const pending = new Map();
    let seq = 0,
      active;
    const send = (msg) => child.stdin.write(JSON.stringify(msg) + "\n");
    let closed = false;
    function rpc(method, params) {
      if (closed) return Promise.reject(Error("Worker closed"));
      return new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        send({ id, method, params });
      });
    }
    let finished = false,
      stopTimers;
    function finish() {
      if (finished) return;
      finished = true;
      stopTimers?.();
      exited.resolve();
      cleanup(dir);
    }
    function fail(error) {
      if (closed) return;
      closed = true;
      onClose(child, exited.promise);
      for (const p of pending.values()) p.reject(error);
      pending.clear();
      active?.reject(error);
      stopTimers = retire(child, finish);
    }
    const streamError = () =>
      fail(new TransientFailure("Codex worker stream failed"));
    const invalid = () => fail(Error("Invalid Codex response"));
    child.stdin.on("error", streamError);
    child.stdout.on("error", streamError);
    child.stderr.on("error", streamError);
    child.stderr.resume();
    child.on("error", fail);
    const stopped = () =>
      fail(new TransientFailure("Codex stopped. Check the CLI version and login."));
    child.on("exit", stopped);
    child.on("close", () => {
      stopped();
      finish();
    });

    function event(method, data, bytes) {
      const turn = active;
      if (
        closed ||
        !turn ||
        turn.complete ||
        ![
          "item/completed",
          "thread/tokenUsage/updated",
          "turn/completed",
        ].includes(method)
      )
        return;
      if (!validId(data?.threadId)) return invalid();
      if (data.threadId !== turn.id) return;
      // Notifications may precede turn/start's acknowledgement.
      if (!turn.turnId) {
        turn.bytes += bytes;
        if (turn.early.length >= 128 || turn.bytes > MAX_FRAME)
          return invalid();
        turn.early.push([method, data]);
        return;
      }
      const id = method === "turn/completed" ? data.turn?.id : data.turnId;
      if (!validId(id)) return fail(Error("Invalid Codex completion"));
      if (id !== turn.turnId || (data.turnId != null && data.turnId !== id))
        return;
      if (method === "item/completed") {
        const item = data.item;
        if (!validId(item?.type)) return invalid();
        if (item.type !== "agentMessage") return;
        if (item.phase != null && item.phase !== "final_answer") return;
        if (typeof item.text !== "string" || turn.answer !== undefined)
          return invalid();
        turn.answer = item.text;
      } else if (method === "thread/tokenUsage/updated") {
        turn.usage = data.tokenUsage?.last;
      } else {
        turn.complete = true;
        if (data.turn.status !== "completed")
          turn.reject(upstream(data.turn.error));
        else if (turn.answer === undefined)
          turn.reject(Error("Invalid batch answer"));
        else turn.resolve(turn.answer);
      }
    }
    async function readWorker() {
      const decoder = new TextDecoder("utf-8", { fatal: true });
      for await (const frame of frames(child.stdout)) {
        if (closed) continue;
        if (!frame) return invalid();
        let m;
        try {
          m = JSON.parse(decoder.decode(frame));
        } catch {
          return invalid();
        }
        if (!m || typeof m !== "object") continue;
        if (m.id == null) {
          event(m.method, m.params, frame.length);
        } else if (m.method) {
          send({ id: m.id, error: { code: -32601, message: "Disabled" } });
        } else {
          const p = pending.get(m.id);
          pending.delete(m.id);
          if (m.error) p?.reject(upstream(m.error));
          else p?.resolve(m.result);
        }
      }
      stopped();
    }
    readWorker().catch(streamError);
    async function initialize() {
      await rpc("initialize", {
        clientInfo: { name: "lev", version },
        capabilities: {
          experimentalApi: true,
          // Lev validates the complete message. Skip the duplicate text stream.
          optOutNotificationMethods: ["item/agentMessage/delta"],
        },
      });
      send({ method: "initialized" });
      const account = (await rpc("account/read", { refreshToken: false }))
        ?.account;
      if (account?.type !== "chatgpt") throw loginError(home);
    }
    async function inspect() {
      const timer = setTimeout(
        () =>
          fail(
            Error(
              "Codex did not respond within 30 seconds. Check connectivity and retry lev doctor.",
            ),
          ),
        30000,
      );
      try {
        await initialize();
        let cursor = null;
        const seen = new Set();
        do {
          const page = await rpc("model/list", {
            modelProvider: "openai",
            limit: 100,
            cursor,
          });
          if (
            !Array.isArray(page?.data) ||
            (page.nextCursor != null &&
              (typeof page.nextCursor !== "string" ||
                seen.has(page.nextCursor)))
          )
            throw Error(
              "Invalid Codex model list. Update Codex and try again.",
            );
          seen.add(page.nextCursor);
          const match = page.data.find(
            (m) => m && !m.hidden && (m.model === model || m.id === model),
          );
          if (match) {
            if (
              !Array.isArray(match.supportedReasoningEfforts) ||
              !match.supportedReasoningEfforts.some(
                (o) => o?.reasoningEffort === "low",
              )
            )
              throw Error(
                "Luna Low is unavailable. Update Codex or choose another account with lev setup.",
              );
            return;
          }
          cursor = page.nextCursor;
        } while (cursor);
        throw Error(
          "GPT-6 Luna is missing from this account's model list. Update Codex or select another profile with lev setup.",
        );
      } finally {
        clearTimeout(timer);
        fail(Error("Inspection finished"));
      }
    }
    let ready = false;
    async function run(input, meter, attempt) {
      const batch = batchFormat(input);
      const text = JSON.stringify(batch.input);
      const now = performance.now();
      const timeout =
        attempt.deadline === undefined
          ? batchTimeout(input.length, Buffer.byteLength(text))
          : Math.ceil(attempt.deadline - now);
      attempt.deadline ??= now + timeout;
      let timer;
      try {
        if (timeout <= 0) throw Error("Luna timed out");
        timer = setTimeout(() => fail(Error("Luna timed out")), timeout);
        if (!ready) {
          attempt.phase = "initialize";
          await initialize();
          ready = true;
        }
        // Recheck after initialization and between batches on warm workers.
        checkProfile(home);
        attempt.phase = "thread";
        const result = await rpc("thread/start", {
          model,
          modelProvider: "openai",
          ...(tier
            ? { serviceTier: tier === "priority" ? "priority" : "default" }
            : {}),
          ephemeral: true,
          cwd: dir,
          approvalPolicy: "never",
          sandbox: "read-only",
          baseInstructions: batch.instructions,
          developerInstructions: "",
          config: { mcp_servers: {} },
        });
        if (!validId(result?.thread?.id)) throw Error("Invalid Codex response");
        if (
          result.modelProvider !== "openai" ||
          (result.thread.modelProvider != null &&
            result.thread.modelProvider !== "openai") ||
          result.sandbox?.type !== "readOnly" ||
          (result.sandbox.networkAccess ?? false) !== false ||
          result.approvalPolicy !== "never"
        )
          throw Error("Unexpected Codex worker settings");
        if (result.model !== model) throw Error("Requested Luna unavailable");
        if (
          tier &&
          result.serviceTier !== (tier === "standard" ? "default" : tier)
        )
          throw Error("Unexpected service tier");
        if (performance.now() >= attempt.deadline) throw Error("Luna timed out");
        const id = result.thread.id;
        const done = Promise.withResolvers();
        const turn = { id, ...done, early: [], bytes: 0 };
        active = turn;
        // From this point a lost acknowledgement could hide a billable turn.
        attempt.phase = "turn";
        const submission = Promise.all([
          done.promise,
          rpc("turn/start", {
            threadId: id,
            effort: "low",
            outputSchema: batch.schema,
            input: [
              {
                type: "text",
                text,
                text_elements: [],
              },
            ],
          }).then((ack) => {
            if (!validId(ack?.turn?.id)) throw Error("Invalid Codex response");
            turn.turnId = ack.turn.id;
            for (const [method, data] of turn.early) event(method, data);
            turn.early = [];
          }),
        ]);
        let decoded;
        try {
          const [answer] = await submission;
          attempt.phase = "decode";
          decoded = batch.decode(answer);
        } finally {
          active = undefined;
          // Only event() for the acknowledged turn can populate usage.
          // A rejected answer can still represent a billable turn.
          meterUsage(turn.usage, result, meter, decoded === undefined);
        }
        clearTimeout(timer);
        const cleanupTimer = setTimeout(
          () => fail(Error("Unsubscribe timed out")),
          2000,
        );
        try {
          await rpc("thread/unsubscribe", { threadId: id });
        } catch {
          fail(Error("Unsubscribe failed"));
        } finally {
          clearTimeout(cleanupTimer);
        }
        return decoded;
      } catch (e) {
        attempt.retryable =
          e instanceof TransientFailure &&
          (attempt.phase === "initialize" || attempt.phase === "thread");
        fail(e);
        throw e;
      } finally {
        clearTimeout(timer);
      }
    }
    return { child, run, inspect, stop: () => fail(Error("Worker stopped")) };
  } catch (e) {
    cleanup(dir);
    throw e;
  }
}
export async function inspectAccount(config) {
  try {
    const command = await codexCommand(undefined, config.home);
    await lookup(command, config.home);
    await start(command, () => {}, config).inspect();
  } catch (e) {
    throw diagnosticError(e, config.home);
  }
}
// Windows process creation is synchronous. A whole pool resuming from the
// shared catalog lookup can otherwise starve the first workers' RPC replies.
// Yield between launches without waiting for any worker to finish startup.
let launchTurn = Promise.resolve();
function nextLaunch() {
  const turn = launchTurn;
  launchTurn = turn.then(() => new Promise(resolve => setImmediate(resolve)));
  return turn;
}

export function createWorker() {
  let worker,
    previous,
    closing = Promise.resolve();
  function reset(child, exited) {
    if (worker?.child === child) {
      worker = undefined;
      closing = exited;
    }
  }
  return {
    async run(input, meter, config = settings(), signal, attempt = {}) {
      if (
        worker &&
        (previous.home !== config.home || previous.tier !== config.tier)
      ) {
        worker.stop();
        worker = undefined;
      }
      previous = config;
      try {
        if (!worker) {
          await waitForClose(closing, signal);
          checkProfile(config.home);
          const command = await codexCommand(signal, config.home);
          const override = await lookup(command, config.home, signal);
          if (process.platform === "win32") await nextLaunch();
          signal?.throwIfAborted();
          if (attempt.deadline !== undefined && performance.now() >= attempt.deadline)
            throw Error("Luna timed out");
          worker = start(command, reset, config, override);
        }
        return await worker.run(input, meter, attempt);
      } catch (e) {
        throw diagnosticError(e, config.home);
      }
    },
    close: () => {
      worker?.stop();
      worker = undefined;
    },
  };
}
let workers;
export function workerPool(limit) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50)
    throw Error("Invalid worker count");
  if (workers && workers.length !== limit)
    throw Error("Worker limit is fixed at startup");
  workers ??= Array.from({ length: limit }, () =>
    cachedWorker(createWorker(), process.env.LUNA_CACHE_DIR),
  );
  return workers;
}

let current;
export function selectProfile(config) {
  if (current && (current.home !== config.home || current.tier !== config.tier))
    close();
  current = config;
}
export function close() {
  for (const worker of workers ?? []) worker.close();
}
