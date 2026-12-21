import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, appendFile, open, writeFile, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { settingsPath } from "./config.mjs";
import { load, execute } from "./command-pipeline.mjs";

export const help = "jobs submit WORKFLOW.json | list | status ID | pause ID | resume ID | cancel ID";
const root = join(dirname(settingsPath),"jobs");
const valid = id => typeof id==="string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
function folder(id) {
  if (!valid(id)) throw Error("Invalid job ID");
  return join(root,id);
}
// Virus scanners can briefly lock a metadata file on Windows.
// Retry only local metadata I/O. Never replay the workflow or a model turn.
export async function metadataIO(operation) {
  for (let attempt=0; ; attempt++) {
    try { return await operation(); }
    catch (error) {
      if (attempt>=6 || !["EPERM","EACCES","EBUSY"].includes(error.code)) throw error;
      await delay(10 * 2**attempt);
    }
  }
}
// Replacing an open file fails on Windows when clients continuously poll.
// Append small snapshots and read only the last complete record from the tail.
async function save(id,name,data) {
  const path=join(folder(id),name);
  if (name==="workflow")
    return writeFile(path,JSON.stringify(data),{flag:"wx",mode:0o600});
  const record="\n"+JSON.stringify(data)+"\n";
  await metadataIO(()=>appendFile(path,record,{mode:0o600}));
}
export async function latest(path) {
  const handle=await open(path,"r");
  try {
    const {size}=await handle.stat();
    const buffer=Buffer.alloc(Math.min(size,16384));
    const {bytesRead}=await handle.read(buffer,0,buffer.length,size-buffer.length);
    const lines=buffer.toString("utf8",0,bytesRead).split("\n");
    lines.pop();
    for (let i=lines.length-1;i>=0;i--) {
      if (!lines[i]) continue;
      try { return JSON.parse(lines[i]); } catch { /* torn write */ }
    }
    throw Error("No complete snapshot");
  } finally { await handle.close(); }
}
async function read(id,name) {
  const path=join(folder(id),name);
  try {
    return name==="workflow" ? JSON.parse(await readFile(path,"utf8")) :
      await metadataIO(()=>latest(path));
  } catch { throw Error("Job record unavailable"); }
}
function alive(pid) {
  if (!Number.isInteger(pid) || pid<=0) return false;
  try { process.kill(pid,0); return true; }
  catch(e) { return e.code==="EPERM"; }
}
export async function status(id) {
  const row = await read(id,"state");
  if (["running","paused"].includes(row.state) && !alive(row.pid)) row.state="interrupted";
  if (row.state==="queued" && Date.now()-row.updated>30000) row.state="interrupted";
  return row;
}
export async function list() {
  await mkdir(root,{recursive:true,mode:0o700});
  const result=[];
  for (const id of await readdir(root)) {
    if (!valid(id)) continue;
    try { result.push(await status(id)); } catch { /* Half-created job. */ }
  }
  return result.sort((a,b)=>b.updated-a.updated);
}

async function launch(id) {
  const lock = join(folder(id),"launch");
  await writeFile(lock,String(process.pid),{flag:"wx",mode:0o600});
  try {
    const previous = await read(id,"state");
    if (["running","paused"].includes(previous.state) && alive(previous.pid))
      throw Error("Job already active");
    if (previous.state==="queued" && Date.now()-previous.updated<=30000) throw Error("Job starting");
    const generation=randomUUID();
    await save(id,"control","run");
    await save(id,"state",{id,state:"queued",generation,updated:Date.now()});
    const child = spawn(process.execPath,[fileURLToPath(new URL("./job-runner.mjs",import.meta.url)),id,generation],
      {detached:true,windowsHide:true,stdio:"ignore"});
    await once(child,"spawn");
    child.unref();
    return {id,state:"queued"};
  } finally { await unlink(lock); }
}

export async function work(id,generation,ctx) {
  const previous = await read(id,"state");
  if (previous.state!=="queued" || previous.generation!==generation) return;
  const info = {id,pid:process.pid,started:Date.now()};
  let current, writing=Promise.resolve();
  const report = state => {
    const snapshot={...info,...current,state,updated:Date.now()};
    writing=writing.catch(()=>{}).then(()=>save(id,"state",snapshot));
    return writing;
  };
  let pulse;
  const cancelled = Error("cancelled");
  async function control(tally) {
    current=tally;
    clearInterval(pulse);
    let request = await read(id,"control");
    if (request==="pause") {
      await report("paused");
      while (request==="pause") {
        await delay(300);
        request=await read(id,"control");
      }
    }
    if (request==="cancel") throw cancelled;
    if (request!=="run") throw Error("Invalid control state");
    await report("running");
    pulse=setInterval(()=>report("running").catch(()=>{}),1000);
  }
  try {
    await control({});
    const flow = await read(id,"workflow");
    info.workers=ctx.limit;
    const results=await execute(flow,ctx,control);
    Object.assign(info,results);
    clearInterval(pulse);
    await report("completed");
  } catch(e) {
    clearInterval(pulse);
    if (e!==cancelled) info.reason = e.message?.startsWith("Workflow token threshold")
      ? "Workflow budget reached" : "Check workflow, profile, input and output paths";
    if (["EBUSY","EPERM","EACCES","EEXIST","ENOENT","ENOSPC"].includes(e.code))
      info.fileError=e.code;
    await report(e===cancelled ? "cancelled" : "failed");
  }
}

export async function run([action,arg,...extra]) {
  if (extra.length) throw Error(help);
  if (action==="list" && !arg) return list();
  if (action==="submit" && arg) {
    const flow = await load(resolve(arg));
    const id = randomUUID();
    await mkdir(folder(id),{recursive:true,mode:0o700});
    flow.checkpoint ??= join(folder(id),"progress");
    await save(id,"workflow",flow);
    await save(id,"state",{id,state:"created",updated:Date.now()});
    return launch(id);
  }
  if (action==="status") return status(arg);
  if (!["pause","cancel","resume"].includes(action)) throw Error(help);
  const row=await status(arg);
  if (action==="resume" && row.state==="interrupted") return launch(arg);
  if (row.state==="interrupted" && action==="cancel") {
    await save(arg,"state",{...row,state:"cancelled",updated:Date.now()});
    return status(arg);
  }
  if (!["running","queued","paused"].includes(row.state)) throw Error("Job is not active");
  await save(arg,"control",action==="resume" ? "run" : action);
  return {id:arg,requested:action};
}
