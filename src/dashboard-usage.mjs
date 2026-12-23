import { createReadStream } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { activeDir, callInfo, counters, historyPath, localDate, parseRecord } from "./stats.mjs";
import { frames } from "./limits.mjs";

const counts = row => Object.fromEntries(counters.map(key => [key, row?.[key] ?? 0]));
const timestamp = n => Number.isSafeInteger(n) && n > 0 && n <= 8640000000000000 ? n : null;

export async function activeCalls(dir = activeDir) {
  const active = [];
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); }
  catch (e) { if (e.code === "ENOENT") return []; throw e; }
  for (const entry of entries) {
    if (!entry.isFile() || !/^[a-f0-9-]{36}\.json$/.test(entry.name)) continue;
    try {
      const path = join(dir, entry.name);
      if ((await stat(path)).size > 2048) continue;
      const data = JSON.parse(await readFile(path, "utf8"));
      const age = Date.now() - data.updated;
      if (!timestamp(data.updated) || age < 0 || age > 8000 ||
          !timestamp(data.started) || data.started > data.updated) continue;
      const row = parseRecord(JSON.stringify({ ...data, project: "default" }));
      if (row) active.push({ ...callInfo(row), ...counts(row), started: row.started });
    } catch { /* A writer can be updating or removing this snapshot. */ }
  }
  return active.sort((a,b) => b.started - a.started);
}

async function summarize(path, dates) {
  const daily = new Map(), recent = [], totals = counts();
  let invalid = 0;
  for await (const frame of frames(createReadStream(path))) {
    const row = parseRecord(frame);
    if (!row) { invalid++; continue; }
    if (!dates.includes(row.date)) continue;
    if (row.cached_input_tokens > row.input_tokens ||
        counters.some(k => !Number.isSafeInteger(totals[k] + row[k])) ||
        !Number.isSafeInteger(totals.input_tokens + totals.output_tokens + row.input_tokens + row.output_tokens)) {
      invalid++;
      continue;
    }
    // Do not forward project names, unknown fields or raw usage records.
    const info = callInfo(row);
    const key = [row.date, info.source, info.tier].join("/");
    const group = daily.get(key) ?? { date: row.date, source: info.source, tier: info.tier, ...counts() };
    for (const k of counters) {
      group[k] += row[k];
      totals[k] += row[k];
    }
    daily.set(key, group);
    recent.push({ ...info, ...counts(row), date: row.date, started: timestamp(row.started) });
    if (recent.length > 100) recent.shift();
  }
  return { dates, daily: [...daily.values()], recent: recent.reverse(), invalid };
}

// Reuse the bounded summary across clients until the log changes or midnight.
export function usageReader(path = historyPath) {
  let version, saved;
  return async () => {
    const now = new Date();
    const dates = Array.from({ length: 30 }, (_, i) =>
      localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + i - 29)));
    let file;
    try { file = await stat(path); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      version = saved = undefined;
      return { dates, daily: [], recent: [], invalid: 0 };
    }
    if (!file.isFile()) throw Error("Usage history unavailable");
    const next = [file.ino, file.size, file.mtimeMs, dates.at(-1)].join("/");
    if (version !== next) {
      version = next;
      saved = summarize(path, dates).catch(error => {
        if (version === next) version = undefined;
        throw error;
      });
    }
    return saved;
  };
}
