import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { MAX_FRAME, checkOutput } from "../src/limits.mjs";
import { validateItems } from "../src/tools.mjs";
import { workerLimit, splitJobs, planBatch } from "../src/work-queue.mjs";
import { version } from "../src/version.mjs";

function main() {
  const limit = workerLimit(process.env.LUNA_MAX_WORKERS);
  const [file, flag, breakdown, ...extra] = process.argv.slice(2);
  if (
    !file ||
    extra.length ||
    (flag && flag !== "--live") ||
    (breakdown && breakdown !== "--by-question")
  )
    throw Error(
      "Usage: npm run benchmark -- file.json [--live [--by-question]]",
    );
  const rows = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(rows) || !rows.length)
    throw Error("Provide a nonempty JSON array");
  const items = validateItems({
    items: rows.map(({ expected, ...item }) => item),
  });
  for (const [i, item] of items.entries()) {
    if (!item.choices.includes(rows[i].expected))
      throw Error("Invalid expected label at index " + i);
  }
  const jobs = splitJobs(items, planBatch(items.length, limit).batchSize, true);
  checkOutput(items);
  if (Buffer.byteLength(JSON.stringify(items)) + 128 > MAX_FRAME)
    throw Error("Split input into smaller calls");
  if (!flag) {
    console.log(
      "Loaded",
      items.length,
      "items. Add --live to send questions to Codex.",
    );
    process.exit(0);
  }
  const request = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "batch_judge", arguments: { items } },
  };
  const start = performance.now();
  const { stdout, stderr, status, error } = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("../src/lev.mjs", import.meta.url))],
    {
      timeout: Math.max(360000, Math.ceil(jobs.length / limit) * 310000),
      input: [
        {
          jsonrpc: "2.0",
          id: 0,
          method: "initialize",
          params: {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "lev-benchmark", version },
          },
        },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        request,
      ]
        .map((r) => JSON.stringify(r) + "\n")
        .join(""),
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, LUNA_METER: "1" },
    },
  );
  const seconds = (performance.now() - start) / 1000;
  if (error || status !== 0)
    throw error ?? Error("Lev failed to start. Check the runtime and tier.");
  const [hello, response] = stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  if (!hello.result?.serverInfo || response?.id !== 1)
    throw Error("Invalid Lev handshake or missing result");
  if (response.error || response.result.isError)
    throw Error(response.error?.message ?? response.result.content[0].text);
  const labels = JSON.parse(response.result.content[0].text);
  if (labels.length !== items.length) throw Error("Incomplete response");
  const correct = labels.filter(
    (answer, i) => answer === rows[i].expected,
  ).length;
  const byQuestion = new Map();
  if (breakdown)
    for (const [i, item] of items.entries()) {
      const group = byQuestion.get(item.question) ?? { items: 0, correct: 0 };
      group.items++;
      if (labels[i] === rows[i].expected) group.correct++;
      byQuestion.set(item.question, group);
    }
  const usage = stderr
    .split(/\r?\n/)
    .filter((l) => l.startsWith('{"input_tokens"'))
    .map((l) => JSON.parse(l));
  const meteringComplete =
    usage.length === jobs.length &&
    usage.every((u) =>
      ["input_tokens", "cached_input_tokens", "output_tokens"].every((k) =>
        Number.isSafeInteger(u[k]),
      ),
    );
  const sum = (key) =>
    meteringComplete ? usage.reduce((n, item) => n + item[key], 0) : null;
  console.log(
    JSON.stringify(
      {
        items: rows.length,
        correct,
        accuracy: correct / rows.length,
        byQuestion: breakdown ? Object.fromEntries(byQuestion) : undefined,
        seconds,
        itemsPerSecond: rows.length / seconds,
        workerLimit: limit,
        workers: Math.min(limit, jobs.length),
        scheduledRequests: jobs.length,
        meteringComplete,
        meteredRequests: usage.length,
        input: sum("input_tokens"),
        cached: sum("cached_input_tokens"),
        output: sum("output_tokens"),
      },
      null,
      2,
    ),
  );
}
try {
  main();
} catch (e) {
  console.error("Benchmark failed: " + e.message);
  process.exitCode = 1;
}
