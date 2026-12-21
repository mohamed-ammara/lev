import { extname, join, isAbsolute } from "node:path";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { model, publicError } from "./config.mjs";
import { version } from "./version.mjs";
import { template } from "./command-template.mjs";
import { workerPool } from "./engine.mjs";
import { rows } from "./file-rows.mjs";
import { planJobs, adaptiveBulk } from "./work-queue.mjs";
import { batchFormat } from "./batch-format.mjs";
import { validate } from "./tools.mjs";

export const help = "estimate INPUT --template NAME[@VERSION] [--sample N]";

async function cached(item,config) {
  const root = process.env.LUNA_CACHE_DIR;
  if (!root || !isAbsolute(root)) return false;
  const key = createHash("sha256").update(JSON.stringify([version,model,"low",
    config.home || join(homedir(),".codex"),config.tier,item.question,item.text,item.choices])).digest("hex");
  try {
    const entry = JSON.parse(await readFile(join(root,"lev-v1",key.slice(0,4)+".json"),"utf8"));
    const age = Date.now()-entry.time;
    return entry.key === key && Number.isInteger(entry.index) && entry.index >= 0 &&
      entry.index < item.choices.length && age >= 0 && age < 7*86400000;
  } catch { return false; }
}

export async function run([input,opt,ref,sampleFlag,n,...extra], ctx) {
  const count = sampleFlag === undefined ? 0 : Number(n);
  const format = extname(input || "").toLowerCase();
  if (opt !== "--template" || !ref || ![".csv",".json",".jsonl"].includes(format) ||
      extra.length || (sampleFlag !== undefined && (sampleFlag !== "--sample" ||
        !Number.isInteger(count) || count < 1 || count > 500))) throw Error(help);
  const {column,question,choices} = await template(ref);
  const {config,limit} = ctx;
  let header, key = column, total = 0, hits = 0, batches = 0, workers = 0, bytes = 0;
  const sample = [], pending = [];
  function flush() {
    if (!pending.length) return;
    const jobs = planJobs(pending,limit);
    batches += jobs.length;
    workers = Math.max(workers,Math.min(jobs.length,limit));
    for (const group of jobs) {
      const {instructions,input,schema} = batchFormat(group);
      bytes += Buffer.byteLength(JSON.stringify([instructions,input,schema]));
    }
    pending.length = 0;
  }
  try {
    for await (const row of rows(input,format)) {
      if (format === ".csv" && !header) {
        header = row;
        key = header.indexOf(column);
        if (key < 0 || new Set(header).size !== header.length || header.includes("label")) throw Error();
        continue;
      }
      if (header ? row.length !== header.length : !row || Array.isArray(row) ||
          typeof row !== "object" || !Object.hasOwn(row,key) || Object.hasOwn(row,"label")) throw Error();
      const item = validate({question,text:row[key],choices});
      total++;
      if (await cached(item,config)) { hits++; continue; }
      pending.push(item);
      if (pending.length === 500) flush();
      if (sample.length < count) sample.push(item);
      else if (count) {
        const index = Math.floor(Math.random()*(total-hits));
        if (index < count) sample[index] = item;
      }
    }
    flush();
  } catch { throw Error("Check the input format, fields and limits near row " + (total+1)); }
  if (!total) throw Error("No data rows");
  const misses = total-hits;
  const report = { rows:total, potential_cache_hits:hits, batches, workers,
    estimated_tokens:Math.ceil(bytes/3.5 + misses*8), estimated_seconds:null, sample_rows:sample.length };
  if (sample.length) {
    let used = 0, complete = true;
    const start = performance.now();
    try {
      await adaptiveBulk(sample,workerPool(limit),{config,record({usage}) {
        if (!usage) complete = false;
        else used += usage.inputTokens + usage.outputTokens;
      }});
    } catch(e) { throw Error(publicError(e,config.home)); }
    report.sample_tokens = complete ? used : null;
    if (complete) report.estimated_tokens = Math.ceil(used*misses/sample.length);
    report.estimated_seconds = Math.ceil((performance.now()-start)*misses/sample.length/1000);
  }
  return report;
}
