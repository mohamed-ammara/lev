import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { homedir } from "node:os";
import { workerPool } from "./engine.mjs";
import { checkProfile, model, publicError } from "./config.mjs";
import { version } from "./version.mjs";
import { validate } from "./tools.mjs";
import { planJobs, runJobs } from "./work-queue.mjs";
import { csvLine, fileBatches } from "./file-rows.mjs";
import { logRecord } from "./meter.mjs";

function options([input, ...args]) {
  const opts = {};
  while (args.length) {
    const key = args.shift();
    const value = args.shift();
    if (!["--column", "--question", "--choices", "--output", "--checkpoint"].includes(key) ||
        !value || Object.hasOwn(opts, key)) throw Error("Invalid file options. Run lev --help.");
    opts[key] = value;
  }
  const format = extname(input || "").toLowerCase();
  const output = opts["--output"];
  const column = opts["--column"];
  if (!column || !output || ![".csv", ".json", ".jsonl"].includes(format) ||
      extname(output).toLowerCase() !== format)
    throw Error("Specify a column and matching CSV, JSON or JSONL input and output files.");
  const { question, choices } = validate({
    question: opts["--question"], text: "",
    choices: opts["--choices"]?.split(",").map(s => s.trim()),
  });
  return { input, format, output, column, question, choices, checkpoint: opts["--checkpoint"] };
}

// Each completed chunk is reusable only for the same ordered model inputs.
export async function classify(items, config, workers, checkpoint, hooks = {}) {
  // Local input errors should reach the caller before checking persisted
  // results. Only worker errors need Codex diagnostic filtering.
  const jobs = planJobs(items, workers.length);
  const choices = items[0].choices;
  let file;
  if (checkpoint) {
    checkProfile(config.home);
    const hash = createHash("sha256").update(JSON.stringify([
      version, model, config.home || join(homedir(), ".codex"), config.tier,
      items[0].question, choices, items.map(item => item.text),
    ])).digest("hex");
    file = join(checkpoint, hash + ".json");
    try {
      const indices = JSON.parse(await readFile(file, "utf8"));
      if (Array.isArray(indices) && indices.length === items.length &&
          indices.every(i => Number.isInteger(i) && i >= 0 && i < choices.length))
        hooks.hit?.();
        return indices.map(i => choices[i]);
      throw Error();
    } catch (e) {
      if (e.code !== "ENOENT") throw Error("Invalid checkpoint. Use a fresh checkpoint directory.");
    }
  }
  let labels;
  try {
    labels = await runJobs(jobs, workers, { config, onUsage: hooks.onUsage,
      onFailure: hooks.onFailure, beforeBatch: hooks.beforeBatch });
  } catch (e) {
    throw Error(publicError(e, config.home));
  }
  if (file) {
    const data = JSON.stringify(labels.map(label => choices.indexOf(label)));
    await publish(file, data);
  }
  return labels;
}

// Probe both destinations before spending quota. A copy or rename fallback
// could expose incomplete files or overwrite another writer's output.
export async function linkFile(temp, file) {
  try {
    await link(temp, file);
  } catch (error) {
    if (["EPERM", "EXDEV", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EINVAL"].includes(error.code))
      throw Error("Output and checkpoint directories must support hard links. Choose a local filesystem that supports them.");
    throw error;
  }
}

export async function checkLinks(dir) {
  const probe = join(dir, ".lev-" + randomUUID());
  await writeFile(probe, "", { flag: "wx", mode: 0o600 });
  try {
    await linkFile(probe, probe + ".link");
    await unlink(probe + ".link");
  } finally {
    await unlink(probe);
  }
}

// Atomically expose a complete file without replacing a competing writer.
async function publish(file, data) {
  const temp = file + "." + randomUUID();
  try {
    await writeFile(temp, data, { flag: "wx", mode: 0o600 });
    await linkFile(temp, file);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

export const filterBlock = (rows, labels) => rows.filter((_, i) => labels[i] === "yes");

export async function judgeFile(args, config, limit, filter = false) {
  const opts = options(args);
  const { format, output, question, choices, checkpoint } = opts;
  if (filter && (choices.length !== 2 || choices[0] !== "yes" || choices[1] !== "no"))
    throw Error("Filtering uses yes and no choices");
  let matches = 0;
  try {
    await lstat(output);
    throw Error("Output already exists. Choose a new file.");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const outputDir = dirname(output);
  await checkLinks(outputDir);
  if (checkpoint && checkpoint !== outputDir) {
    await mkdir(checkpoint, { recursive: true, mode: 0o700 });
    await checkLinks(checkpoint);
  }
  const workers = workerPool(limit);
  const temp = output + "." + randomUUID();
  const handle = await open(temp, "wx", 0o600);
  const csv = format === ".csv", array = format === ".json";
  let count = 0;
  const onHeader = header => handle.writeFile(csvLine(filter ? header : [...header, "label"]));
  try {
    if (array) await handle.writeFile("[\n");
    for await (const batch of fileBatches(opts, { filter, onHeader })) {
      const items = batch.map(({ text }) => ({ question, choices, text }));
      const labels = await classify(items, config, workers, checkpoint);
      const selected = filter ? filterBlock(batch, labels) : batch;
      const block = selected.map(({ row }, i) => {
        if (csv) return csvLine(filter ? row : [...row, labels[i]]);
        const line = JSON.stringify(filter ? row : { ...row, label: labels[i] });
        return (array && (matches || i) ? "," : "") + line + "\n";
      }).join("");
      if (block) await handle.writeFile(block);
      matches += selected.length;
      count += batch.length;
      logRecord({ rows_completed: count });
    }
    if (array) await handle.writeFile("]\n");
    await handle.close();
    await linkFile(temp, output);
    return filter ? { rows: count, matches } : { rows: count };
  } finally {
    await handle.close();
    await unlink(temp).catch(() => {});
  }
}
