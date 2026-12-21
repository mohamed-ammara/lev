import { spawn } from "node:child_process";
import { fstatSync } from "node:fs";
import { environment } from "./config.mjs";

// An inherited Windows pipe can block synchronously even before write()
// returns. Only the relay touches that pipe. The MCP process writes to a
// Node-created asynchronous pipe and never waits for a slow log reader.
let relay, disabled = false, blocked = false, dropped = 0;

function startRelay() {
  const child = spawn(process.execPath, ["-e", "process.stdin.pipe(process.stderr)"], {
    stdio: ["pipe", "ignore", 2],
    windowsHide: true,
    env: { ...environment(), NODE_OPTIONS: "" },
  });
  function disable() {
    disabled = true;
    child.stdin?.destroy();
  }
  child.once("error", disable);
  child.stdin.on("error", disable);
  child.once("exit", disable);
  child.stdin.on("drain", () => {
    blocked = false;
    reportDropped();
  });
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
    direct ??= process.stderr.isTTY || fstatSync(2).isFile();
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
  if (!relay?.stdin || relay.exitCode !== null || relay.signalCode !== null) return;
  reportDropped();
  relay.stdin.end();
  const timer = setTimeout(() => {
    relay.stdin.destroy();
    relay.kill("SIGKILL");
  }, 1000);
  relay.once("close", () => clearTimeout(timer));
}
