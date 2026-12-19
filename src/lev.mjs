import { planJobs, runJobs, workerLimit } from "./work-queue.mjs";
import { close, workerPool, selectProfile } from "./engine.mjs";
import {
  settings,
  missingCLI,
  discoveryFailed,
  globalInstructions,
  requireCleanProfile,
} from "./config.mjs";
import { version } from "./version.mjs";
import { tool, batch as batchTool, validate, validateItems } from "./tools.mjs";
import { frames, MAX_FRAME, checkOutput } from "./limits.mjs";

import { once } from "node:events";
let workers;
try {
  requireCleanProfile();
  workers = workerPool(workerLimit(process.env.LUNA_MAX_WORKERS));
} catch (e) {
  console.error("Lev: " + e.message);
  process.exit(1);
}
const batch = {
  ...batchTool,
  description: batchTool.description + " Worker limit: " + workers.length + ".",
};
const decoder = new TextDecoder("utf-8", { fatal: true });
const outputStop = new AbortController();
// Each producer awaits its write, so at most one frame per producer can wait.
let writing = Promise.resolve();
function send(obj) {
  writing = writing
    .then(async () => {
      if (stopping) return;
      if (
        !process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...obj }) + "\n")
      ) {
        await once(process.stdout, "drain", { signal: outputStop.signal });
      }
    })
    .catch(shutdown);
  return writing;
}
const error = (id, code, message) => send({ id, error: { code, message } });
const failure = (id, text) =>
  send({ id, result: { isError: true, content: [{ type: "text", text }] } });
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const identifier = (v) =>
  (typeof v === "string" && v.length <= 256) || Number.isSafeInteger(v);
const pending = new Map();
let queue = Promise.resolve(),
  active,
  stopping = false,
  queuedBytes = 0,
  phase = "new";

// Only these fixed messages can cross the worker/client boundary.
function publicError(e, home) {
  const message = e?.message;
  if (typeof message !== "string") return "Judgment failed. Run lev doctor.";
  if (message.startsWith("ChatGPT sign-in required."))
    return process.platform === "win32" && !home
      ? "ChatGPT sign-in required. Sign in to Codex Desktop or run codex login, then lev doctor."
      : "ChatGPT sign-in required. Run codex login for the selected profile, then lev doctor.";
  if (
    [
      missingCLI,
      globalInstructions,
      discoveryFailed,
      "Luna timed out",
      "Invalid batch JSON",
      "Invalid batch answer",
      "Invalid Codex response",
      "Unexpected Codex worker settings",
      "Codex worker stream failed",
      "Invalid batch answer count",
      "Unexpected service tier",
      "Invalid Codex completion",
      "Requested Luna unavailable",
      "Codex stopped. Check the CLI version and login.",
      "Codex request failed. Check access and run lev doctor.",
      "Cannot load the bundled model catalog. Update the Codex installation and rerun lev doctor.",
    ].includes(message)
  )
    return message;
  return "Judgment failed. Check your profile and run lev doctor.";
}

// Admission captures preferences before the call can wait behind another turn.
function enqueue(id, params, bytes) {
  if (pending.size >= 32 || queuedBytes + bytes > 2 * MAX_FRAME)
    return error(id, -32000, "Lev queue full. Retry later.");
  const many = params.name === batch.name;
  let jobs, config;
  try {
    const items = many
      ? validateItems(params.arguments)
      : [validate(params.arguments)];
    checkOutput(items);
    jobs = planJobs(items, workers.length);
  } catch (e) {
    return failure(
      id,
      many
        ? e.message
        : e.message.replace(/^Item 0 exceeds /, "Input exceeds "),
    );
  }
  try {
    config = settings();
  } catch {
    return failure(
      id,
      "Invalid Lev settings. Check the profile and run lev setup.",
    );
  }
  const progressToken = params._meta?.progressToken;
  pending.set(id, {
    id,
    bytes,
    many,
    jobs,
    config,
    progressToken,
    controller: new AbortController(),
  });
  queuedBytes += bytes;
  if (!active) queue = runQueue();
}

function release(job) {
  pending.delete(job.id);
  queuedBytes -= job.bytes;
}
function cancel(id) {
  const job = pending.get(id);
  if (!job) return;
  if (active === job) job.controller.abort();
  else release(job);
}

// Map iteration preserves admission order and permits immediate removal.
async function runQueue() {
  while (pending.size && !stopping) {
    active = pending.values().next().value;
    const { id, many, jobs, config, progressToken, controller } = active;
    const { signal } = controller;
    try {
      if (signal.aborted) return;
      selectProfile(config);
      signal.addEventListener("abort", close, { once: true });
      const labels = await runJobs(jobs, workers, {
        config,
        signal,
        progress: identifier(progressToken)
          ? (progress, total) =>
              send({
                method: "notifications/progress",
                params: { progressToken, progress, total },
              })
          : undefined,
      });
      if (!signal.aborted)
        await send({
          id,
          result: {
            content: [
              { type: "text", text: many ? JSON.stringify(labels) : labels[0] },
            ],
            structuredContent: many ? { labels } : { label: labels[0] },
          },
        });
    } catch (e) {
      if (!signal.aborted) await failure(id, publicError(e, config.home));
    } finally {
      signal.removeEventListener("abort", close);
      release(active);
      active = undefined;
    }
  }
}

function dispatch(frame) {
  if (stopping) return;
  if (frame === null) return error(null, -32600, "Message exceeds 8 MiB");
  let req;
  try {
    const line = decoder.decode(frame);
    if (!line.trim()) return;
    req = JSON.parse(line);
  } catch {
    return error(null, -32700, "Parse error");
  }
  if (!object(req) || req.jsonrpc !== "2.0" || typeof req.method !== "string")
    return error(null, -32600, "Invalid request");
  const { id, method, params } = req;
  if (id === undefined) {
    if (method === "notifications/initialized" && phase === "initializing")
      phase = "ready";
    if (method === "notifications/cancelled") cancel(params?.requestId);
    return;
  }
  if (!identifier(id) || pending.has(id))
    return error(null, -32600, "Invalid or duplicate request ID");
  if (params !== undefined && !object(params))
    return error(id, -32602, "Expected object parameters");
  switch (method) {
    case "initialize": {
      if (phase !== "new") return error(id, -32600, "Already initialized");
      if (
        typeof params?.protocolVersion !== "string" ||
        !params.protocolVersion ||
        !object(params.capabilities) ||
        typeof params.clientInfo?.name !== "string" ||
        !params.clientInfo.name.trim() ||
        typeof params.clientInfo.version !== "string" ||
        !params.clientInfo.version.trim()
      )
        return error(
          id,
          -32602,
          "Expected protocolVersion, capabilities and clientInfo",
        );
      const supported = ["2025-06-18", "2025-11-25"];
      phase = "initializing";
      return send({
        id,
        result: {
          protocolVersion: supported.includes(params.protocolVersion)
            ? params.protocolVersion
            : supported.at(-1),
          capabilities: { tools: {} },
          serverInfo: { name: "lev", version },
        },
      });
    }
    case "ping":
      return send({ id, result: {} });
    case "tools/list":
    case "tools/call":
      if (phase !== "ready")
        return error(id, -32002, "Complete MCP initialization first");
      if (method === "tools/list")
        return send({ id, result: { tools: [tool, batch] } });
      if (
        ![tool.name, batch.name].includes(params?.name) ||
        !object(params.arguments)
      )
        return error(id, -32602, "Expected a known tool and arguments object");
      return enqueue(id, params, frame.length);
    default:
      return error(id, -32601, "Unknown method");
  }
}

function shutdown() {
  stopping = true;
  outputStop.abort();
  for (const id of pending.keys()) cancel(id);
  close();
  process.stdin.destroy();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
process.stdout.on("error", shutdown);
try {
  for await (const frame of frames(process.stdin)) {
    await dispatch(frame);
    await writing;
  }
  // Piped callers close stdin after submitting a complete set of requests.
  await queue;
} catch {
  // Destroying stdin during deliberate shutdown can end the iterator early.
  if (!stopping) process.exitCode = 1;
  shutdown();
} finally {
  close();
}
