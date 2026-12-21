import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { planBatch, runJobs, splitJobs } from "../src/work-queue.mjs";
import { workerPool, close } from "../src/engine.mjs";
import { meteringEnabled, settings } from "../src/config.mjs";
import { finishMeter } from "../src/meter.mjs";
import { validateItems } from "../src/tools.mjs";

const [workload, policy, flag, ...extra] = process.argv.slice(2);
if (
  !["documents", "edge", "mixed"].includes(workload) ||
  !["before", "after"].includes(policy) ||
  (flag && flag !== "--live") ||
  extra.length
)
  throw Error(
    "Usage: node benchmarks/scheduler.mjs documents|edge|mixed before|after [--live]",
  );
const mixed = JSON.parse(
  readFileSync(new URL("./mixed.json", import.meta.url)),
);
const rows =
  workload === "documents"
    ? Array.from({ length: 20 }, (_, i) => {
        const expected = i % 2 ? "failed" : "passed";
        const record = "Report " + i + " final result: " + expected + ".";
        return {
          text: record.padEnd(30720, ". stable telemetry values "),
          question: "What was the final result?",
          choices: ["passed", "failed"],
          expected,
        };
      })
    : workload === "edge"
      ? Array.from({ length: 5001 }, (_, i) => mixed[i % 100])
      : mixed;
const items = validateItems({
  items: rows.map(({ expected, ...item }) => item),
});
// This runner uses the scheduler directly, without spawning the MCP server.
// Keep the historical workload independent of local cache and history settings.
delete process.env.LUNA_CACHE_DIR;
process.env.LUNA_STATS = "0";
// Historical policies were measured with a fixed ten-slot pool.
const workers = workerPool(10);
const legacy = policy === "before" && workload === "edge";
const { count, batchSize } = planBatch(items.length, workers.length);
const jobs = splitJobs(items, legacy ? 500 : batchSize, !legacy);
const pool = policy === "before" ? workers.slice(0, count) : workers;
const summary = {
  workload,
  policy,
  workerLimit: workers.length,
  sha256: createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
  items: items.length,
  batches: jobs.length,
  workers: Math.min(pool.length, jobs.length),
};
if (!flag) {
  console.log(JSON.stringify(summary));
  process.exit(0);
}
const records = [];
meteringEnabled();
const options = {
  config: { ...settings(), tier: "standard" },
  record: (r) => records.push(r),
};
try {
  const start = performance.now();
  // Replay the reported split without applying the newer task grouping policy.
  const labels = await runJobs(jobs, pool, options);
  const seconds = (performance.now() - start) / 1000;
  const meteredRequests = records.filter((r) =>
    ["inputTokens", "cachedInputTokens", "outputTokens"].every((k) =>
      Number.isSafeInteger(r.usage?.[k]),
    ),
  ).length;
  const total = (key) => records.reduce((n, r) => n + r.usage[key], 0);
  const meteringComplete =
    records.length === jobs.length &&
    meteredRequests === jobs.length &&
    ["inputTokens", "cachedInputTokens", "outputTokens"].every((key) =>
      Number.isSafeInteger(total(key)),
    );
  const sum = (key) => (meteringComplete ? total(key) : null);
  console.log(
    JSON.stringify({
      ...summary,
      meteredRequests,
      meteringComplete,
      seconds,
      correct: labels.filter((l, i) => l === rows[i].expected).length,
      input: sum("inputTokens"),
      cached: sum("cachedInputTokens"),
      output: sum("outputTokens"),
    }),
  );
} finally {
  close();
  finishMeter();
}
