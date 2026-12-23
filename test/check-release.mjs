import { batchFormat } from "../src/batch-format.mjs";
import { planBatch, planJobs, splitJobs } from "../src/work-queue.mjs";
import { validateItems } from "../src/tools.mjs";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter(Boolean);
const decoder = new TextDecoder("utf-8", { fatal: true });
for (const file of files) {
  if (
    !/\.(md|json|mjs|svg|py|yml)$|^(\.gitignore|\.gitattributes|LICENSE)$/.test(
      file,
    )
  )
    continue;
  try {
    if (decoder.decode(readFileSync(file)).includes("\uFFFD")) throw Error();
  } catch {
    throw Error("Invalid UTF-8 or replacement character in " + file);
  }
}
const manifest = JSON.parse(readFileSync("benchmarks/provenance.json"));
const digest = createHash("sha256")
  .update(
    readFileSync("benchmarks/mixed.json", "utf8").replaceAll("\r\n", "\n"),
  )
  .digest("hex");
if (digest !== manifest.workloads["mixed.json"])
  throw Error("Mixed benchmark hash changed");
console.log("Verified release text and synthetic workload");
import assert from "node:assert/strict";
for (const [workload, policy, batches, workers] of [
  ["documents", "before", 5, 1],
  ["documents", "after", 5, 5],
  ["mixed", "before", 4, 4],
  ["mixed", "after", 4, 4],
  ["edge", "before", 11, 10],
  ["edge", "after", 20, 10],
]) {
  const plan = JSON.parse(
    execFileSync(
      process.execPath,
      ["benchmarks/scheduler.mjs", workload, policy],
      { encoding: "utf8" },
    ),
  );
  assert.deepEqual(
    [plan.batches, plan.workers],
    [batches, workers],
    workload + " " + policy,
  );
}
const scaling = JSON.parse(readFileSync("benchmarks/colab-scaling.json"));
assert.equal(scaling.synthetic_sha256, digest);
assert.equal(scaling.results.length, 12);
assert.equal(scaling.results.reduce((n, r) => n + r.metered_batches, 0), 440);
const sustained = JSON.parse(readFileSync("benchmarks/colab-sustained.json"));
assert.equal(sustained.public_sha256, scaling.public_sha256);
assert.equal(sustained.results.length, 5);
for (const run of sustained.results) {
  assert.equal(run.call_seconds.length, run.calls);
  assert.equal(run.call_correct.length, run.calls);
  assert.equal(run.call_correct.reduce((a, b) => a + b), run.correct);
  assert.equal(run.metering_complete, true);
  assert.equal(run.metered_batches, run.workers * run.calls);
  assert.equal(run.batch_failures, 0);
  const active = run.call_seconds.reduce((a, b) => a + b);
  assert.ok(run.seconds >= active - run.calls * 1e-6);
  for (const timings of Object.values(run.trace_seconds ?? {})) {
    assert.equal(timings.length, run.calls);
    assert.ok(timings.every((t, i) => t >= 0 && t <= run.call_seconds[i]));
  }
}
const mixed = JSON.parse(readFileSync("benchmarks/mixed.json"));
const items = validateItems({
  items: Array(100).fill(mixed).flat().map(({ expected, ...item }) => item),
});
for (const [limit, distinct] of [[10, 1], [20, 1], [30, 30], [40, 2], [50, 1]]) {
  const jobs = splitJobs(items, planBatch(items.length, limit).batchSize, true);
  const payloads = jobs.map(job => JSON.stringify(batchFormat(job, { compact: false })));
  assert.equal(new Set(payloads).size, distinct);
  const compactPayloads = jobs.map(job => JSON.stringify(batchFormat(job)));
  assert.equal(new Set(compactPayloads).size, distinct);
}
// Verify the actual grouped prompt and schema sequence against the v1.4.0
// Colab trials (unweighted, legacy label format) and verify production defaults.
for (const [limit, count, hash] of [
  [10, 20, "bd5c0e3615a0a6c0473e53ac5eae4a14c12f662742d73881641f8678801ca205"],
  [50, 50, "24b44b1b9c4523a55ee995e8ab471f1714fe0484ec692d58a2f52276803f1420"],
]) {
  const jobs = planJobs(items, limit, () => 1);
  assert.equal(jobs.length, count);
  const prompts = createHash("sha256");
  for (const job of jobs) {
    const { instructions, input, schema } = batchFormat(job, { compact: false });
    assert.equal(job.length, items.length / count);
    prompts.update(JSON.stringify([instructions, input, schema]));
  }
  assert.equal(prompts.digest("hex"), hash, "v1.4.0 prompts at " + limit);
}
const prodJobs = planJobs(items, 10);
assert.equal(prodJobs.length, 20);
assert.ok(prodJobs.every(job => job.length === 500));
assert.equal(prodJobs.filter(job => Boolean(batchFormat(job).input.blocks)).length, 12);
assert.equal(prodJobs.filter(job => Boolean(batchFormat(job).input.items)).length, 8);
console.log("Verified grouped synthetic prompts and schemas at 10 and 50 workers");
const affinity = JSON.parse(readFileSync("benchmarks/colab-affinity.json"));
assert.equal(affinity.results.length, 12);
assert.equal(affinity.results.reduce((n, r) => n + r.incorrect, 0), 51);
assert.equal(affinity.results.reduce((n, r) => n + r.input_tokens + r.output_tokens, 0), 5655560);
const memory = JSON.parse(readFileSync("benchmarks/windows-memory.json"));
assert.equal(memory.slice(0, 4).reduce((n, r) => n + r.correct, 0), 17520);
assert.equal(memory.slice(4).reduce((n, r) => n + r.correct, 0), 996);
console.log("Verified measurement totals and distinct synthetic payloads");
// Direct Node invocations don't inherit npm_execpath. Prefer the npm bundled
// with this Node installation over invoking a shell or a Windows shim.
function bundledNpm() {
  const bins = new Set([dirname(process.execPath)]);
  try {
    bins.add(dirname(realpathSync(process.execPath)));
  } catch {
    // The original executable path may still have an adjacent npm.
  }
  for (const bin of bins) {
    const cli = [
      resolve(bin, "node_modules/npm/bin/npm-cli.js"),
      resolve(bin, "../lib/node_modules/npm/bin/npm-cli.js"),
      resolve(bin, "../share/nodejs/npm/bin/npm-cli.js"),
    ].find(existsSync);
    if (cli) return cli;
  }
}
const launcher = process.env.npm_execpath;
const npm = /(?:^|[\\/])npm-cli\.js$/i.test(launcher) ? launcher : bundledNpm();
if (!npm) {
  console.error("Run npm run check:release (npm.cmd run check:release on Windows).");
  process.exit(1);
}
const report = JSON.parse(
  execFileSync(
    process.execPath,
    [npm, "pack", "--dry-run", "--json"],
    { encoding: "utf8" },
  ),
);
// npm versions return either an array or an object keyed by package name.
const packs = Object.values(report);
assert.equal(packs.length, 1);
const [pack] = packs;
const expected = [
  "LICENSE",
  "README.md",
  "package.json",
  "luna.mjs",
  "assets/icon.svg",
  "assets/wordmark.svg",
  ...files.filter((f) => /^src\/[^/]+\.mjs$/.test(f)),
];
assert.deepEqual(pack.files.map((f) => f.path).sort(), expected.sort());
assert.ok(expected.includes(JSON.parse(readFileSync("package.json")).bin.lev));
console.log("Verified six scheduler plans and package contents");
