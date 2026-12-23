import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { settingsPath } from "./config.mjs";

export const help = "benchmarks import REPORT.json [--source local|colab|windows|wsl|linux|macos]";
const root = join(dirname(settingsPath), "benchmarks");
const sources = ["local","colab","windows","wsl","linux","macos"];
const verdicts = ["pass","review","regression"];
const count = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => Number.isFinite(n) && n > 0;
const invalid = () => { throw Error("Expected a complete, metered Lev benchmark report."); };

// Only these numeric measurements and fixed labels cross the import boundary.
// Revalidate persisted files too, even if someone edited one by hand.
function trial(t) {
  if (!t || !count(t.items) || !t.items || !count(t.correct) || t.correct > t.items ||
      !positive(t.seconds) || !positive(t.items / t.seconds) ||
      !count(t.input_tokens) || !count(t.output_tokens) ||
      !count(t.input_tokens + t.output_tokens)) invalid();
  return { items: t.items, correct: t.correct, seconds: t.seconds,
    input_tokens: t.input_tokens, output_tokens: t.output_tokens };
}

function clean(record) {
  const { at, source, workers, verdict, trials, wall } = record;
  const single = verdict === "single";
  if (!sources.includes(source) || !count(at) || !at || at > 8640000000000000 ||
      !count(workers) || workers < 1 || workers > 50 ||
      (!single && !verdicts.includes(verdict)) || !Array.isArray(trials) ||
      (single ? trials.length !== 1 : !trials.length || trials.length % 2 !== 0) ||
      trials.length > 512 || (wall != null && !positive(wall))) invalid();
  const rows = trials.map((t,i) => {
    const row = trial(t);
    if (single) return { ...row, role: "single" };
    if (!["baseline","candidate"].includes(t.role) ||
        (i % 2 && trials[i-1].role === t.role) || t.items !== trials[0].items) invalid();
    return { ...row, role: t.role };
  });
  const hash = /^[a-f0-9]{8}$/;
  const dataset = typeof record.dataset === "string" && hash.test(record.dataset) ? record.dataset : null;
  return { at, source, workers, verdict, dataset, wall: wall ?? null, trials: rows };
}

export function normalize(input, source, modified) {
  const report = input?.report ?? input;
  if (!report || typeof report !== "object" || report.error) invalid();
  const at = Date.parse(input.meta?.started_utc) || Math.floor(modified);
  const digest = report.dataset_sha256 ?? report.sha256;
  const dataset = typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest) ? digest.slice(0,8) : null;
  if (Array.isArray(report.trials)) {
    if (!verdicts.includes(report.verdict) || !count(report.pairs) || report.pairs * 2 !== report.trials.length ||
        report.trials.some((t,i) => t?.error || t?.meteringComplete !== true ||
          t.limit !== report.workers || t.pair !== Math.floor(i/2)+1)) invalid();
    return clean({ at, source, dataset, workers: report.workers, verdict: report.verdict,
      wall: report.wall_items_per_second, trials: report.trials });
  }
  if (report.meteringComplete !== true || report.verdict != null || report.pairs != null) invalid();
  return clean({ at, source, dataset, workers: report.limit ?? report.workerLimit, verdict: "single",
    trials: [{ ...report, input_tokens: report.input_tokens ?? report.input,
      output_tokens: report.output_tokens ?? report.output }] });
}

export async function run([action, file, flag, source, ...extra]) {
  if (action !== "import" || !file || extra.length ||
      (flag !== undefined && (flag !== "--source" || !sources.includes(source)))) throw Error(help);
  let record;
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > 16 * 1024 * 1024) invalid();
    const data = JSON.parse((await readFile(file,"utf8")).replace(/^\uFEFF/, ""));
    record = normalize(data, source ?? "local", info.mtimeMs);
    summarize(record);
  } catch { throw Error("Cannot import report. Use a complete, metered Lev JSON result up to 16 MiB."); }
  const id = createHash("sha256").update(JSON.stringify(record.trials)).digest("hex");
  await mkdir(root, { recursive: true, mode: 0o700 });
  try {
    await writeFile(join(root,id+".json"),JSON.stringify(record),{ mode: 0o600, flag: "wx" });
  } catch (e) {
    if (e.code === "EEXIST") return { imported: false, reason: "Already imported" };
    throw Error("Cannot save benchmark summary");
  }
  return { imported: true, source: record.source, trials: record.trials.length };
}

function metrics(trials) {
  const times = trials.map(t => t.seconds).sort((a,b) => a-b);
  const mid = Math.floor(times.length/2);
  const median = times.length % 2 ? times[mid] : times[mid-1] + (times[mid] - times[mid-1])/2;
  const sum = k => trials.reduce((s,t) => s+t[k],0);
  const items = sum("items");
  const tokens = sum("input_tokens")+sum("output_tokens");
  if (!count(items) || !count(tokens) || !positive(median)) invalid();
  return { items, correct: sum("correct"), tokens, rate: trials[0].items/median,
    seconds: trials.map(t => t.seconds) };
}

function summarize({ trials, ...summary }) {
  const baseline = trials.filter(t => t.role === "baseline");
  return { ...summary, baseline: baseline.length ? metrics(baseline) : null,
    candidate: metrics(trials.filter(t => t.role !== "baseline")) };
}

export function reportReader(dir = root) {
  const cache = new Map();
  return async () => {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); }
    catch (error) { if (error.code === "ENOENT") entries = []; else throw error; }
    const reports = [], seen = new Set();
    let invalidRecords = 0;
    for (const entry of entries) {
      if (!entry.isFile() || !/^[a-f0-9]{64}\.json$/.test(entry.name)) continue;
      const path = join(dir,entry.name);
      seen.add(path);
      try {
        const file = await stat(path);
        if (file.size > 256 * 1024) invalid();
        const version = file.mtimeMs + "/" + file.size;
        if (cache.get(path)?.version !== version) {
          const summary = summarize(clean(JSON.parse(await readFile(path,"utf8"))));
          const result = { ...summary, id: entry.name.slice(0,12) };
          cache.set(path, { version, result });
        }
        reports.push(cache.get(path).result);
      } catch { invalidRecords++; }
    }
    for (const path of cache.keys()) if (!seen.has(path)) cache.delete(path);
    reports.sort((a,b) => b.at-a.at);
    return { reports: reports.slice(0,100), invalid: invalidRecords };
  };
}
