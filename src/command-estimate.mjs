import { extname } from "node:path";
import { publicError } from "./config.mjs";
import { template } from "./command-template.mjs";
import { workerPool } from "./engine.mjs";
import { fileBatches } from "./file-rows.mjs";
import { planJobs, adaptiveBulk } from "./work-queue.mjs";
import { batchFormat } from "./batch-format.mjs";
import { cachePlan } from "./result-cache.mjs";

export const help = "estimate INPUT --template NAME[@VERSION] [--sample N]\n" +
  "Scans locally by default. --sample sends up to 500 uncached items to Codex.";

export async function run([input, opt, ref, sampleFlag, n, ...extra], ctx) {
  const count = sampleFlag === undefined ? 0 : Number(n);
  const format = extname(input || "").toLowerCase();
  if (opt !== "--template" || !ref || ![".csv", ".json", ".jsonl"].includes(format) ||
      extra.length || (sampleFlag !== undefined && (sampleFlag !== "--sample" ||
        !Number.isInteger(count) || count < 1 || count > 500))) throw Error(help);
  const { column, question, choices } = await template(ref);
  const { config, limit } = ctx;
  const root = process.env.LUNA_CACHE_DIR;
  let total = 0, hits = 0, batches = 0, workers = 0, bytes = 0, misses = 0;
  const sample = [];
  for await (const batch of fileBatches({ input, format, column, question })) {
    const items = batch.map(({ text }) => ({ question, choices, text }));
    total += items.length;
    let turns = 0;
    // File commands schedule full groups first. Removing hits before planning
    // would change the split and undercount turns with partial cache coverage.
    for (const group of planJobs(items, limit)) {
      let pending = group;
      if (root) {
        const plan = await cachePlan(group, config, root);
        hits += plan.keys.filter(key => plan.labels.has(key)).length;
        pending = plan.pending;
      }
      if (!pending.length) continue;
      turns++;
      const prompt = batchFormat(pending);
      bytes += Buffer.byteLength(JSON.stringify([prompt.instructions, prompt.input, prompt.schema]));
      for (const item of pending) {
        misses++;
        if (sample.length < count) sample.push(item);
        else if (count) {
          const index = Math.floor(Math.random() * misses);
          if (index < count) sample[index] = item;
        }
      }
    }
    batches += turns;
    workers = Math.max(workers, Math.min(turns, limit));
  }
  const report = {
    rows: total, potential_cache_hits: hits, batches, workers,
    estimated_tokens: Math.ceil(bytes / 3.5 + misses * 8),
    estimated_seconds: null, sample_rows: sample.length,
  };
  if (sample.length) {
    let used = 0, complete = true, measured = 0;
    const start = performance.now();
    try {
      await adaptiveBulk(sample, workerPool(limit), {
        config,
        record({ usage, size }) {
          if (!usage) complete = false;
          else if (!usage.cacheOnly) {
            used += usage.inputTokens + usage.outputTokens;
            measured += usage.liveItems ?? size;
          }
        },
      });
    } catch (e) {
      throw Error(publicError(e, config.home));
    }
    report.sample_tokens = complete ? used : null;
    report.sample_live_rows = complete ? measured : null;
    // If another process filled the cache during the scan, zero usage is
    // known but gives no live rate to extrapolate. Keep the local estimate.
    if (complete && measured) {
      report.estimated_tokens = Math.ceil(used * misses / measured);
      report.estimated_seconds = Math.ceil((performance.now() - start) * misses / measured / 1000);
    }
  }
  return report;
}
