import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { homedir } from "node:os";
import { close, workerPool } from "./engine.mjs";
import { model, publicError } from "./config.mjs";
import { version } from "./version.mjs";
import { validate } from "./tools.mjs";
import { adaptiveBulk } from "./work-queue.mjs";
import { csvLine, rows } from "./file-rows.mjs";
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
async function classify(items, config, workers, checkpoint) {
  const choices = items[0].choices;
  let file;
  if (checkpoint) {
    const hash = createHash("sha256").update(JSON.stringify([
      version, model, config.home || join(homedir(), ".codex"), config.tier,
      items[0].question, choices, items.map(item => item.text),
    ])).digest("hex");
    file = join(checkpoint, hash + ".json");
    try {
      const indices = JSON.parse(await readFile(file, "utf8"));
      if (Array.isArray(indices) && indices.length === items.length &&
          indices.every(i => Number.isInteger(i) && i >= 0 && i < choices.length))
        return indices.map(i => choices[i]);
      throw Error();
    } catch (e) {
      if (e.code !== "ENOENT") throw Error("Invalid checkpoint. Use a fresh checkpoint directory.");
    }
  }
  let labels;
  try {
    labels = await adaptiveBulk(items, workers, { config });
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
async function linkFile(temp, file) {
  try {
    await link(temp, file);
  } catch (error) {
    if (["EPERM", "EXDEV", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EINVAL"].includes(error.code))
      throw Error("Output and checkpoint directories must support hard links. Choose a local filesystem that supports them.");
    throw error;
  }
}

async function checkLinks(dir) {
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
  const { input, format, output, column, question, choices, checkpoint } = options(args);
  if (filter && (choices.length !== 2 || choices[0] !== "yes" || choices[1] !== "no"))
    throw Error("Filtering uses yes and no choices");
  let matches = 0;
  try {
    await lstat(output);
    throw Error("Output already exists. Choose a new file.");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (checkpoint) await mkdir(checkpoint, { recursive: true, mode: 0o700 });
  for (const dir of new Set([dirname(output), checkpoint].filter(Boolean))) await checkLinks(dir);
  const workers = workerPool(limit);
  const temp = output + "." + randomUUID();
  const handle = await open(temp, "wx", 0o600);
  const csv = format === ".csv", array = format === ".json";
  let header, index, count = 0, batch = [], bytes = 0;
  async function flush() {
    if (!batch.length) return;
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
    batch = [];
    bytes = 0;
    logRecord({ rows_completed: count });
  }
  try {
    if (array) await handle.writeFile("[\n");
    for await (const row of rows(input, format)) {
      if (csv && !header) {
        header = row;
        index = header.indexOf(column);
        if (index < 0 || (!filter && header.includes("label")) || new Set(header).size !== header.length)
          throw Error("Check CSV headers, selected column and existing label column.");
        await handle.writeFile(csvLine(filter ? header : [...header, "label"]));
        continue;
      }
      if (csv ? row.length !== header.length :
          !row || typeof row !== "object" || Array.isArray(row) ||
          !Object.hasOwn(row, column) || (!filter && Object.hasOwn(row, "label")))
        throw Error("Invalid record or existing label at row " + (count + batch.length + 1));
      const text = row[csv ? index : column];
      validate({ question, text });
      bytes += Buffer.byteLength(JSON.stringify(row));
      batch.push({ row, text });
      if (batch.length >= 500 || bytes >= 4 * 1024 * 1024) await flush();
    }
    await flush();
    if (!count) throw Error("No data rows");
    if (array) await handle.writeFile("]\n");
    await handle.close();
    await linkFile(temp, output);
    return filter ? { rows: count, matches } : { rows: count };
  } catch (e) {
    if (e instanceof SyntaxError || e.code === "ERR_ENCODING_INVALID_ENCODED_DATA")
      throw Error("Invalid UTF-8 or JSON input near row " + (count + batch.length + 1));
    throw e;
  } finally {
    close();
    await handle.close();
    await unlink(temp).catch(() => {});
  }
}
