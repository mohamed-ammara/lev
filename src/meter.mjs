import { spawn } from "node:child_process";
import { fstatSync } from "node:fs";
import { environment } from "./config.mjs";

// An inherited Windows pipe can block synchronously even before write()
// returns. Only the relay touches that pipe. The MCP process writes to a
// Node-created asynchronous pipe and never waits for a slow log reader.
let relay, disabled = false, blocked = false, dropped = 0;
let ready = false, shutdownTimer;

function boundShutdown(ms) {
  clearTimeout(shutdownTimer);
  shutdownTimer = setTimeout(() => {
    relay.stdin.destroy();
    relay.kill("SIGKILL");
  }, ms);
}

function startRelay() {
  const script = 'process.stdout.write("ready"); process.stdin.pipe(process.stderr)';
  const child = spawn(process.execPath, ["-e", script], {
    stdio: ["pipe", "pipe", 2],
    windowsHide: true,
    env: { ...environment(), NODE_OPTIONS: "" },
  });
  function disable() {
    disabled = true;
    child.stdin?.destroy();
  }
  child.once("error", disable);
  child.once("close", () => clearTimeout(shutdownTimer));
  child.stdout.on("error", disable);
  child.stdout.once("data", () => {
    ready = true;
    if (finished) boundShutdown(1000);
  });
  child.stdin.on("error", disable);
  child.once("exit", disable);
  child.stdin.on("drain", () => {
    blocked = false;
    reportDropped();
  });
  // A CLI cleanup callback can produce the first warning after the command
  // has returned. Let the event loop reach beforeExit even in that case.
  child.unref();
  child.stdin.unref();
  child.stdout.unref();
  process.once("beforeExit", finishMeter);
  return child;
}

function reportDropped() {
  if (!dropped || disabled || !relay?.stdin.writable) return;
  blocked = !relay.stdin.write(JSON.stringify({ meter_dropped: dropped }) + "\n");
  dropped = 0;
}

let direct, finished = false;
export function logRecord(record) {
  if (disabled || finished) return;
  try {
    const line = typeof record === "string" ? record : JSON.stringify(record);
    if (direct === undefined) {
      const stat = fstatSync(2);
      direct = stat.isFile() || stat.isCharacterDevice() || !!process.stderr.isTTY;
    }
    if (direct) {
      console.error(line);
      return;
    }
    relay ??= startRelay();
    // Respect the pipe's high-water mark without queuing more records.
    if (blocked) dropped++;
    else blocked = !relay.stdin.write(line + "\n");
  } catch {
    // A closed diagnostic stream must not turn a valid answer into a failure.
    disabled = true;
  }
}

export function finishMeter() {
  if (finished) return;
  finished = true;
  process.removeListener("beforeExit", finishMeter);
  if (disabled || !relay?.stdin || relay.exitCode !== null || relay.signalCode !== null) return;
  reportDropped();
  relay.stdin.end();
  // Allow a cold Node process to start before charging its flush time.
  // Both a stalled startup and a reader that never drains remain bounded.
  boundShutdown(ready ? 1000 : 5000);
}
