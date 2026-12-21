import { appendFileSync, mkdirSync, createReadStream } from "node:fs";
import { dirname, join } from "node:path";
import { settingsPath } from "./config.mjs";
import { frames } from "./limits.mjs";

const dir = dirname(settingsPath);
const path = join(dir, "usage.jsonl");
const projectName = /^[a-zA-Z0-9_.-]{1,64}$/;
const dateFormat = /^\d{4}-\d{2}-\d{2}$/;
function localDate() {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0")].join("-");
}

const counters = ["calls", "failed_calls", "failed_attempts", "completed_items",
  "batches", "unmetered_batches", "input_tokens", "cached_input_tokens",
  "output_tokens", "elapsed_ms"];
const empty = () => Object.fromEntries(counters.map(key => [key, 0]));

export async function track(options, run) {
  if (process.env.LUNA_STATS !== "1") return run(options);
  const project = process.env.LUNA_PROJECT || "default";
  if (!projectName.test(project)) throw Error("Invalid LUNA_PROJECT");
  const row = { date: localDate(), project, ...empty(), calls: 1 };
  const start = performance.now();
  try {
    return await run({
      ...options,
      onFailure(error, details) {
        row.failed_attempts++;
        options.onFailure?.(error, details);
      },
      record(result) {
        row.batches++;
        row.completed_items += result.size;
        if (!result.usage) row.unmetered_batches++;
        else {
          row.input_tokens += result.usage.inputTokens;
          row.cached_input_tokens += result.usage.cachedInputTokens;
          row.output_tokens += result.usage.outputTokens;
        }
        options.record?.(result);
      },
    });
  } catch (e) {
    row.failed_calls++;
    throw e;
  } finally {
    row.elapsed_ms = Math.round(performance.now() - start);
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      appendFileSync(path, JSON.stringify(row) + "\n", { mode: 0o600 });
    } catch {
      console.error("Lev: could not save usage statistics.");
    }
  }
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
    for await (const frame of frames(createReadStream(path))) {
      let row;
      try {
        row = JSON.parse(frame.toString());
        if (typeof row.project !== "string" || !projectName.test(row.project) ||
            typeof row.date !== "string" || !dateFormat.test(row.date) ||
            !counters.every(k => Number.isSafeInteger(row[k]) && row[k] >= 0))
          throw Error();
      } catch {
        invalid++;
        continue;
      }
      if ((date !== "all" && row.date !== date) || (project && project !== row.project)) continue;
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
