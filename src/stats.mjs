import { appendFileSync, mkdirSync, createReadStream, writeFileSync, unlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { settingsPath } from "./config.mjs";
import { frames } from "./limits.mjs";
import { logRecord } from "./meter.mjs";

const dir = dirname(settingsPath);
export const historyPath = join(dir, "usage.jsonl");
export const activeDir = join(dir, "active");
const projectName = /^[a-zA-Z0-9_.-]{1,64}$/;
const dateFormat = /^\d{4}-\d{2}-\d{2}$/;
export function localDate(d = new Date()) {
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0")].join("-");
}

export const counters = ["calls", "failed_calls", "failed_attempts", "completed_items",
  "batches", "unmetered_batches", "input_tokens", "cached_input_tokens",
  "output_tokens", "elapsed_ms"];
const empty = () => Object.fromEntries(counters.map(key => [key, 0]));
let warned = false;

const methods = new Set(["judge","filter","estimate","template","search","pipeline",
  "batch_judge","batch_score","batch_rank","batch_dedupe","batch_filter","semantic_search",
  "batch_evaluate","batch_extract","batch_consensus","batch_verify","semantic_diff",
  "batch_discover","batch_adaptive","batch_optimize"]);

export function callInfo(data) {
  return {
    source: ["mcp","cli","job"].includes(data?.source) ? data.source : "legacy",
    method: methods.has(data?.method) ? data.method : "unknown",
    tier: ["standard","priority"].includes(data?.tier) ? data.tier : "default",
  };
}

// Publish only long-running calls. Keep the heartbeat independent of the
// history log so a crash cannot leave a permanently running call in history.
function heartbeat(row) {
  const file = join(activeDir, randomUUID() + ".json");
  let created = false;
  const timer = setInterval(() => {
    try {
      if (!created) mkdirSync(activeDir, { recursive: true, mode: 0o700 });
      const { project, ...summary } = row;
      writeFileSync(file, JSON.stringify({ ...summary, updated: Date.now() }),
        { flag: created ? "w" : "wx", mode: 0o600 });
      created = true;
    } catch { /* Live monitoring must never interrupt a judgment. */ }
  }, 1000).unref();
  return () => {
    clearInterval(timer);
    if (created) try { unlinkSync(file); } catch { /* expires in the reader */ }
  };
}

export function statsProject() {
  const enabled = process.env.LUNA_STATS ?? "0";
  if (enabled === "0") return;
  if (enabled !== "1") throw Error("Set LUNA_STATS to 0 or 1.");
  const project = process.env.LUNA_PROJECT || "default";
  if (!projectName.test(project)) throw Error("Invalid LUNA_PROJECT");
  return project;
}

export async function track(options, run) {
  const project = statsProject();
  if (!project) return run(options);
  const row = { date: localDate(), project, ...callInfo(options.config),
    started: Date.now(), ...empty(), calls: 1 };
  const stop = heartbeat(row);
  const start = performance.now();
  try {
    return await run({
      ...options,
      onFailure(error, details) {
        row.failed_attempts++;
        options.onFailure?.(error, details);
      },
      onUsage(usage) {
        if (!usage) row.unmetered_batches++;
        else {
          row.input_tokens += usage.inputTokens;
          row.cached_input_tokens += usage.cachedInputTokens;
          row.output_tokens += usage.outputTokens;
        }
        options.onUsage?.(usage);
      },
      record(result) {
        row.batches++;
        row.completed_items += result.size;
        options.record?.(result);
      },
    });
  } catch (e) {
    row.failed_calls++;
    throw e;
  } finally {
    row.elapsed_ms = Math.round(performance.now() - start);
    stop();
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      appendFileSync(historyPath, JSON.stringify(row) + "\n", { mode: 0o600 });
    } catch {
      if (!warned) logRecord("Lev: could not save usage statistics.");
      warned = true;
    }
  }
}

export function parseRecord(frame) {
  try {
    const row = JSON.parse(frame.toString());
    if (typeof row.project === "string" && projectName.test(row.project) &&
        typeof row.date === "string" && dateFormat.test(row.date) &&
        counters.every(k => Number.isSafeInteger(row[k]) && row[k] >= 0))
      return row;
  } catch { /* malformed or oversized line */ }
}

export async function stats([period = "today", project, ...extra]) {
  const date = period === "today" ? localDate() : period;
  if (extra.length || (date !== "all" && !dateFormat.test(date)) ||
      (project !== undefined && !projectName.test(project)))
    throw Error("Usage: lev stats [today|YYYY-MM-DD|all] [project]");
  const totals = empty();
  const byProject = new Map();
  let invalid = 0;
  try {
    for await (const frame of frames(createReadStream(historyPath))) {
      const row = parseRecord(frame);
      if (!row) {
        invalid++;
        continue;
      }
      if ((date !== "all" && row.date !== date) || (project && project !== row.project)) continue;
      // Reject the entire record if any sum would lose integer precision.
      if (counters.some(key => !Number.isSafeInteger(totals[key] + row[key]))) {
        invalid++;
        continue;
      }
      if (!byProject.has(row.project)) byProject.set(row.project, empty());
      for (const key of counters) {
        totals[key] += row[key];
        byProject.get(row.project)[key] += row[key];
      }
    }
  } catch (e) {
    if (e.code !== "ENOENT") throw Error("Cannot read Lev usage history");
  }
  return { date, totals, projects: Object.fromEntries(byProject), invalid_records: invalid,
    items_per_second: totals.elapsed_ms ? totals.completed_items * 1000 / totals.elapsed_ms : null,
    complete: !invalid && !totals.failed_calls && !totals.unmetered_batches };
}
