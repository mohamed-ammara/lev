// Offline PR check. Compare both trees on the same synthetic rows without
// starting Codex. Payload bytes are a proxy, not a count of billable tokens.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [base, candidate = ".", ...extra] = process.argv.slice(2);
if (!base || extra.length) throw Error("Usage: node benchmarks/check-plans.mjs BASE [CANDIDATE]");
// Match the public sample's first-seen task order for batch allocation.
const tasks = [2, 77, 4, 6].map((n, i) => ({
  question: "Task " + i,
  choices: Array.from({ length: n }, (_, j) => i + "-" + j),
}));

async function replay(root, rows) {
  const source = name => import(pathToFileURL(resolve(root, "src", name)).href);
  const { planJobs, executeJobs } = await source("work-queue.mjs");
  const { batchFormat } = await source("batch-format.mjs");
  const expected = rows.map(({ choices }, i) => choices[Math.floor(i / 4) % choices.length]);
  const jobs = planJobs(structuredClone(rows), 30);
  const remaining = new Set(rows.map(row => row.text));
  const hash = createHash("sha256");
  let bytes = 0;
  const workers = Array.from({ length: 30 }, (_, slot) => ({
    async run(batch) {
      const { instructions, input, schema, decode } = batchFormat(batch);
      const payload = JSON.stringify([instructions, input, schema]);
      hash.update(payload);
      bytes += Buffer.byteLength(payload);
      const answers = {};
      for (const [key, value] of Object.entries(input.items ?? input.questions)) {
        const text = input.items ? value : value.text;
        assert.ok(remaining.delete(text), "Unexpected or duplicate synthetic row");
        const i = Number(text);
        const choices = input.items ? input.choices : input.choices[value.choices];
        assert.deepEqual(choices, rows[i].choices);
        assert.equal(input.items ? input.question : value.question, rows[i].question);
        answers[key] = expected[i];
      }
      if (slot % 2) await new Promise(resolve => setImmediate(resolve));
      return decode(JSON.stringify(answers));
    },
  }));
  assert.deepEqual(await executeJobs(jobs, workers), expected);
  assert.equal(remaining.size, 0, "Missing synthetic rows");
  return { batches: jobs.length, bytes, sha256: hash.digest("hex") };
}

for (const [name, size] of [["mixed", 50], ["grouped", 1000]]) {
  const rows = Array.from({ length: size }, (_, i) => ({ ...tasks[i % tasks.length], text: String(i) }));
  const before = await replay(base, rows);
  const after = await replay(candidate, rows);
  console.log(JSON.stringify({ name, before, after }));
  if (after.batches > before.batches || after.bytes > before.bytes * 1.05) {
    console.error("::error::" + name + " uses more batches or over 5% more prompt and schema bytes");
    process.exitCode = 1;
  } else if (before.sha256 !== after.sha256) {
    console.warn("::warning::" + name + " worker requests changed. Run the live paired benchmark before merging.");
  }
}
