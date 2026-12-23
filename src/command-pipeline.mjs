import { randomUUID } from "node:crypto";
import { dirname, extname, resolve } from "node:path";
import { open, mkdir, unlink, lstat, readFile } from "node:fs/promises";
import { rows } from "./file-rows.mjs";
import { classify, checkLinks, linkFile } from "./file-judge.mjs";
import { limitWorkers } from "./budget.mjs";
import { validate } from "./tools.mjs";
import { workerPool } from "./engine.mjs";

export const help = "pipeline WORKFLOW.json";
const yes = ["yes","no"];
const scores = Array.from({length:100},(_,i)=>String(100-i));
const invalid = () => { throw Error("Invalid workflow. Check paths, column and steps."); };
function fields(value,keys) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(k=>!keys.includes(k))) invalid();
}

export function workflow(data, base) {
  fields(data,["name","source","column","steps","output","checkpoint","max_tokens"]);
  const {source,output,column,steps,checkpoint,max_tokens} = data;
  if (![source,output,column].every(s=>typeof s === "string" && s.trim()) ||
      ![".csv",".jsonl",".json"].includes(extname(source).toLowerCase()) ||
      extname(output).toLowerCase()!==".jsonl" ||
      !Array.isArray(steps) || !steps.length || steps.length>12 ||
      (checkpoint !== undefined && (typeof checkpoint !== "string" || !checkpoint.trim())) ||
      (max_tokens !== undefined && (!Number.isSafeInteger(max_tokens) || max_tokens < 1))) invalid();
  const checks = new Set();
  const stages = steps.map((step,i)=>{
    fields(step,["filter","evaluate","dedupe","rank"]);
    if (Object.keys(step).length!==1) invalid();
    const [[op,options]] = Object.entries(step);
    if (op==="evaluate") {
      fields(options,["criteria"]);
      if (!Array.isArray(options.criteria) || !options.criteria.length || options.criteria.length>10) invalid();
      for (const q of options.criteria) {
        validate({question:q,text:""});
        if (checks.has(q) || q.length>200 || ["__proto__","constructor","prototype"].includes(q)) invalid();
        checks.add(q);
      }
    } else {
      fields(options,op==="rank" ? ["condition","top_k"] : ["condition"]);
      validate({question:options.condition,text:""});
      if (op==="rank") validate({question:scorePrompt(options.condition),text:""});
      if (op==="rank" && (i!==steps.length-1 || !Number.isInteger(options.top_k) ||
          options.top_k<1 || options.top_k>10000)) invalid();
    }
    return {op,...options};
  });
  return {source:resolve(base,source),output:resolve(base,output),column,stages,max_tokens,
    checkpoint:checkpoint ? resolve(base,checkpoint) : undefined};
}

export async function load(path) {
  if (!path) throw Error(help);
  let data;
  try { data = JSON.parse(await readFile(path,"utf8")); }
  catch { throw Error("Cannot read workflow JSON"); }
  return workflow(data,dirname(resolve(path)));
}

const scorePrompt = condition => "Score 1 (worst) to 100 (best): "+condition;

export function pipelineTally(workers=0) {
  return {rows:0,written:0,turns:0,tokens:0,missing_usage:0,checkpoint_hits:0,
    judged:0,failures:0,retries:0,busy:0,workers};
}

export async function execute(flow,ctx,control=async()=>{}) {
  const {source,column,stages,output,checkpoint,max_tokens} = flow;
  try { await lstat(output); throw Error("Choose a new output path"); }
  catch (e) { if (e.code!=="ENOENT") throw e; }
  await checkLinks(dirname(output));
  if (checkpoint) {
    await mkdir(checkpoint,{recursive:true,mode:0o700});
    await checkLinks(checkpoint);
  }
  const {config,limit} = ctx;
  const pool = workerPool(limit);
  // Keep the same threshold across every stage, criterion and input chunk.
  const slots = max_tokens ? limitWorkers(pool,{max_tokens}) : pool;
  const tally = pipelineTally(slots.length);
  const workers=slots.map(worker=>({
    async run(...args) {
      tally.busy++;
      try { return await worker.run(...args); }
      finally { tally.busy--; }
    }
  }));
  const memory = new Map();
  const top = [];
  const last = stages.at(-1);
  const temp = output+"."+randomUUID();
  const handle = await open(temp,"wx",0o600);
  let spool, offset=0;
  async function ask(texts,question,choices) {
    await control(tally);
    const items = texts.map(text=>validate({question,text,choices}));
    tally.judged+=items.length;
    return classify(items,config,workers,checkpoint,{
      beforeBatch:checkFailure=>control(tally,checkFailure),
      hit:()=>{tally.checkpoint_hits+=items.length;},
      onFailure:(error,{retry})=>{
        if (["Token budget reached","Cannot continue without token usage"].includes(error.message)) return;
        tally.failures++;
        if (retry) tally.retries++;
      },
      onUsage:usage=>{
        if (usage?.cacheOnly) return;
        tally.turns++;
        const total=tally.tokens+usage?.inputTokens+usage?.outputTokens;
        if (Number.isSafeInteger(total)) tally.tokens=total;
        else tally.missing_usage++;
      },
    });
  }
  async function save(records) {
    for (const record of records) {
      await handle.writeFile(JSON.stringify(record)+"\n");
      tally.written++;
    }
  }
  async function processChunk(batch) {
    let current = batch;
    for (const step of stages) {
      if (!current.length) break;
      const texts = current.map(r=>r.row[column]);
      if (step.op==="filter") {
        const labels = await ask(texts,step.condition,yes);
        current = current.filter((_,i)=>labels[i]==="yes");
      } else if (step.op==="evaluate") {
        for (const q of step.criteria) {
          const answers = await ask(texts,q,yes);
          current.forEach((r,i)=>{r.evaluation[q]=answers[i];});
        }
      } else if (step.op==="dedupe") {
        const seen = memory.get(step) || [];
        memory.set(step,seen);
        const fresh = [];
        for (const record of current) {
          const text = record.row[column];
          if (seen.includes(text)) continue;
          if (seen.length >= 100) throw Error("Semantic dedupe allows up to 100 representatives");
          if (seen.length) {
            const labels = await ask(seen.map(s=>JSON.stringify([s,text])),step.condition,yes);
            if (labels.includes("yes")) continue;
          }
          seen.push(text);
          fresh.push(record);
        }
        current = fresh;
      } else {
        const values = await ask(texts,scorePrompt(step.condition),scores);
        // Only keep offsets across chunks. Even unselected metadata can be
        // nearly a megabyte per winner. Never reread a mutable source file.
        const cutoff=top[step.top_k-1]?.score ?? 0;
        for (const [i,record] of current.entries()) {
          const score=Number(values[i]);
          if (score<=cutoff) continue;
          const data=Buffer.from(JSON.stringify({...record,score})+"\n");
          await spool.writeFile(data);
          top.push({index:record.index,score,offset,length:data.length});
          offset+=data.length;
        }
        top.sort((a,b)=>b.score-a.score || a.index-b.index);
        if (top.length>step.top_k) top.length=step.top_k;
      }
    }
    await control(tally);
    if (last.op!=="rank") await save(current);
    tally.rows+=batch.length;
    await control(tally);
  }
  try {
    if (last.op==="rank") spool=await open(temp+".rank","wx+",0o600);
    const format = extname(source).toLowerCase();
    const hasDedupe = stages.some(step => step.op === "dedupe");
    let header, batch=[], bytes=0;
    for await (let row of rows(source,format)) {
      if (format===".csv") {
        if (!header) {
          header=row;
          if (!header.includes(column) || new Set(header).size!==header.length) invalid();
          continue;
        }
        if (row.length!==header.length) invalid();
        const values=row;
        row=Object.fromEntries(header.map((k,i)=>[k,values[i]]));
      }
      if (!row || typeof row!=="object" || Array.isArray(row) || !Object.hasOwn(row,column)) invalid();
      validate({question:"?",text:row[column]});
      if (hasDedupe && JSON.stringify(row[column]).length > 16382)
        throw Error("Dedupe texts must fit two per 32768-character comparison");
      batch.push({index:tally.rows+batch.length,row,evaluation:{}});
      bytes+=Buffer.byteLength(JSON.stringify(row));
      if (batch.length>=250 || bytes>=4194304) {
        await processChunk(batch);
        batch=[]; bytes=0;
      }
    }
    if (batch.length) await processChunk(batch);
    if (!tally.rows) throw Error("No data rows");
    for (const entry of top) {
      const data=Buffer.allocUnsafe(entry.length);
      for (let n=0;n<data.length;) {
        const {bytesRead}=await spool.read(data,n,data.length-n,entry.offset+n);
        if (!bytesRead) throw Error("Incomplete ranking data");
        n+=bytesRead;
      }
      await handle.writeFile(data);
      tally.written++;
    }
    await handle.close();
    await control(tally);
    await linkFile(temp,output);
    return tally;
  } catch (e) {
    if (e instanceof SyntaxError) throw Error("Malformed JSON data");
    throw e;
  } finally {
    if (spool) {
      await spool.close();
      await unlink(temp+".rank").catch(()=>{});
    }
    await handle.close();
    await unlink(temp).catch(()=>{});
  }
}

export async function run([path,...extra],ctx) {
  if (extra.length) throw Error(help);
  return execute(await load(path),ctx);
}
