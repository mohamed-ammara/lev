import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rename, rmdir, readdir, readFile, appendFile, open, writeFile, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { settingsPath } from "./config.mjs";
import { load, execute, pipelineTally } from "./command-pipeline.mjs";

export const help = "jobs submit WORKFLOW.json | list | status ID | pause ID | resume ID | cancel ID";
const root = join(dirname(settingsPath),"jobs");
const valid = id => typeof id==="string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id);
function folder(id) {
  if (!valid(id)) throw Error("Invalid job ID");
  return join(root,id);
}
// Virus scanners can briefly lock a metadata file on Windows.
// Retry only local metadata I/O. Never replay the workflow or a model turn.
const sharingViolation = code=>["EPERM","EACCES","EBUSY"].includes(code);
export async function metadataIO(operation) {
  for (let attempt=0; ; attempt++) {
    try { return await operation(); }
    catch (error) {
      if (attempt>=6 || !sharingViolation(error.code)) throw error;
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
  catch(e) { return e.code!=="ESRCH"; }
}
export async function status(id) {
  const row = await read(id,"state");
  // Running jobs emit a 1s heartbeat; stale updates catch dead runners even if the OS recycled their PID.
  const stale = row.state==="running" && Number.isFinite(row.updated) && Date.now()-row.updated>30000;
  if ((["running","paused"].includes(row.state) && !alive(row.pid)) || stale) {
    row.state="interrupted";
    // Preserve uncertainty across cancellation without guessing a turn count.
    row.usage_uncertain=true;
  }
  if (["created","queued"].includes(row.state) && Date.now()-row.updated>30000) row.state="interrupted";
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

// Serialize launch, runner claim and user control changes across processes.
// Rename a populated directory into place. Stale contenders can only remove
// the exact owner they inspected, never a replacement owner's unique file.
async function transition(id,operation) {
  const dir=join(folder(id),"transition");
  const owner=process.pid+"-"+randomUUID();
  const staging=dir+"-"+owner;
  await mkdir(staging,{mode:0o700});
  let held=false;
  try {
    await writeFile(join(staging,owner),"",{flag:"wx",mode:0o600});
    for (let i=0;!held;i++) {
      try {
        await rename(staging,dir);
        held=true;
      } catch (e) {
        if (!["ENOTEMPTY","EEXIST","EPERM","EACCES","EBUSY"].includes(e.code)) throw e;
        if (i>=80) throw Error("Job transition busy");
        try {
          const entries=await readdir(dir);
          if (entries.length===1) {
            const token=entries[0];
            const pid=Number(token.split("-")[0]);
            if (!Number.isInteger(pid) || pid<1 || !valid(token.slice(token.indexOf("-")+1)))
              throw Error("Invalid job lock");
            if (!alive(pid)) {
              await unlink(join(dir,token));
              await rmdir(dir);
            }
          } else if (!entries.length) await rmdir(dir);
        } catch (err) {
          if (!["ENOENT","ENOTEMPTY","EEXIST","EPERM","EACCES","EBUSY"].includes(err.code)) throw err;
        }
        await delay(25);
      }
    }
    return await operation();
  } finally {
    const location=held ? dir : staging;
    await metadataIO(()=>unlink(join(location,owner))).catch(e=>{if(e.code!=="ENOENT") throw e;});
    try { await metadataIO(()=>rmdir(location)); }
    catch (e) {
      // The token is gone. A contender can reclaim the empty directory.
      // A Windows sharing violation must not undo an acknowledged launch.
      if (!["ENOENT","ENOTEMPTY","EEXIST"].includes(e.code) &&
          !(held && sharingViolation(e.code))) throw e;
    }
  }
}

async function launch(id) {
  // Older jobs used a plain PID file. Check it under the new transition lock.
  const lock=join(folder(id),"launch");
  try {
    const pid=Number(await readFile(lock,"utf8"));
    if (!Number.isInteger(pid) || pid<1 || alive(pid)) throw Error("Job already starting");
    await unlink(lock);
  } catch(e) { if (e.code!=="ENOENT") throw e; }
  const generation=randomUUID();
  await save(id,"control","run");
  await save(id,"state",{id,state:"queued",generation,...pipelineTally(),updated:Date.now()});
  const child = spawn(process.execPath,[fileURLToPath(new URL("./job-runner.mjs",import.meta.url)),id,generation],
    {detached:true,windowsHide:true,stdio:"ignore"});
  await once(child,"spawn");
  child.unref();
  return {id,state:"queued"};
}

export async function work(id,generation,ctx) {
  const info = {id,pid:process.pid,started:Date.now()};
  let current=pipelineTally(), pulse, cancelled=false, writing=Promise.resolve();
  function report(state) {
    const snapshot={...info,...current,state,updated:Date.now()};
    writing=writing.catch(()=>{}).then(()=>save(id,"state",snapshot));
    return writing;
  }
  const claimed=await transition(id,async()=>{
    const previous=await read(id,"state");
    if (previous.state!=="queued" || previous.generation!==generation) return false;
    await report("running");
    return true;
  });
  if (!claimed) return;

  // One queue across all slots. A paused slot blocks every later dispatch.
  let checking=Promise.resolve();
  function control(tally,checkFailure) {
    current=tally;
    checking=checking.then(async()=>{
      checkFailure?.();
      let request=await read(id,"control");
      if (request==="pause") {
        clearInterval(pulse);
        pulse=undefined;
        let busy=tally.busy;
        await report("paused");
        while (request==="pause") {
          await delay(300);
          checkFailure?.();
          if (busy!==tally.busy) {
            busy=tally.busy;
            await report("paused");
          }
          request=await read(id,"control");
        }
      }
      if (request==="cancel") {
        cancelled=true;
        throw Error("Cancelled");
      }
      if (request!=="run") throw Error("Invalid control state");
      checkFailure?.();
      pulse??=setInterval(()=>report("running").catch(()=>{}),1000);
      await report("running");
    });
    return checking;
  }
  try {
    await control(current);
    const flow = await read(id,"workflow");
    await execute(flow,ctx,control);
  } catch(e) {
    if (!cancelled) info.reason = ["Token budget reached","Cannot continue without token usage"].includes(e.message)
      ? "Workflow budget reached or usage unavailable" : "Check workflow, profile, input and output paths";
    if (["EBUSY","EPERM","EACCES","EEXIST","ENOENT","ENOSPC"].includes(e.code))
      info.fileError=e.code;
    clearInterval(pulse);
    await report(cancelled ? "cancelled" : "failed");
    return;
  }
  clearInterval(pulse);
  await report("completed");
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
    await save(id,"state",{id,state:"created",...pipelineTally(),updated:Date.now()});
    return transition(id,()=>launch(id));
  }
  if (action==="status") return status(arg);
  if (!["pause","cancel","resume"].includes(action)) throw Error(help);
  return transition(arg,async()=>{
    const row=await status(arg);
    if (action==="resume" && row.state==="interrupted") return launch(arg);
    if (row.state==="interrupted" && action==="cancel") {
      await save(arg,"state",{...row,state:"cancelled",updated:Date.now()});
      return status(arg);
    }
    if (!["running","queued","paused"].includes(row.state)) throw Error("Job is not active");
    if (await read(arg,"control")==="cancel") throw Error("Cancellation already requested");
    await save(arg,"control",action==="resume" ? "run" : action);
    return {id:arg,requested:action};
  });
}
