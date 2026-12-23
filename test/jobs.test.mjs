import test from "node:test";
import assert from "node:assert/strict";
import { cli } from "./command-helper.mjs";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { latest, metadataIO } from "../src/command-jobs.mjs";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { promisify } from "node:util";
import { workflow } from "../src/command-pipeline.mjs";
import { execFile, spawn } from "node:child_process";
import { executeJobs } from "../src/work-queue.mjs";

test("journal reader skips partial records and reads a bounded tail",async t=>{
  const {write}=cli(t);
  const path=write("journal",'{"rows":1}\n'.repeat(3000)+'{"rows":2}\n{"rows":');
  assert.deepEqual(await latest(path),{rows:2});
});

test("job metadata retries sharing violations but surfaces other failures",async()=>{
  let calls=0;
  const result=await metadataIO(async()=>{
    if (++calls<3) throw Object.assign(Error("sharing violation"),{code:"EPERM"});
    return "ok";
  });
  assert.equal(result,"ok");
  assert.equal(calls,3);
  await assert.rejects(metadataIO(async()=>{
    calls++;
    throw Object.assign(Error("full"),{code:"ENOSPC"});
  }), /full/);
  assert.equal(calls,4);
});

test("detached job reaches a terminal state and refuses invalid IDs",async t=>{
  const {run,env,write,read,path}=cli(t);
  // Pass the mock preload through to the detached Node process too.
  env.NODE_OPTIONS="--import="+pathToFileURL(resolve("test/mock-codex.mjs")).href;
  env.LUNA_STATS="1";
  write("input.csv","text\nhello");
  const manifest = write("job.json",JSON.stringify({
    source:"input.csv",column:"text",output:"out.jsonl",steps:[{filter:{condition:"OK?"}}]
  }));
  const r=run("jobs","submit",manifest);
  assert.equal(r.status,0,r.stderr);
  const {id}=JSON.parse(r.stdout);
  let row;
  const file=path(".lev/jobs/"+id+"/state");
  const readers=Array.from({length:6},async()=>{
    for(let i=0;i<100;i++){
      const entry=await latest(file);
      assert.equal(entry.id,id);
      if(entry.state==="completed") break;
      await delay(4);
    }
  });
  for(let i=0;i<40;i++) {
    await delay(150);
    const response=run("jobs","status",id);
    assert.equal(response.status,0,response.stderr);
    row=JSON.parse(response.stdout);
    if (!["queued","running"].includes(row.state)) break;
  }
  await Promise.all(readers);
  assert.equal(row.state,"completed",JSON.stringify(row));
  const usage=JSON.parse(read(".lev/usage.jsonl"));
  assert.deepEqual([usage.source,usage.method,usage.tier],["job","pipeline","standard"]);
  assert.equal(JSON.parse(read("out.jsonl")).row.text,"hello");
  assert.equal(run("jobs","pause",id).status,1);
  assert.equal(run("jobs","status","../bad").status,1);
  assert.equal(JSON.parse(run("jobs","list").stdout)[0].id,id);
});

test("a paused job observes cancellation before submitting any model work",async t=>{
  const {run,env,write,path}=cli(t);
  const id=randomUUID();
  const dir=".lev/jobs/"+id;
  mkdirSync(path(dir),{recursive:true});
  write(dir+"/state",JSON.stringify({id,state:"queued",generation:"test",updated:Date.now()})+"\n");
  write(dir+"/control",JSON.stringify("pause")+"\n");
  const child=spawn(process.execPath,["src/job-runner.mjs",id,"test"],
    {env,windowsHide:true,stdio:"ignore"});
  const done=once(child,"exit");
  t.after(()=>child.kill());
  let state;
  for (let i=0;i<30;i++) {
    await delay(100);
    state=JSON.parse(run("jobs","status",id).stdout).state;
    if(state==="paused") break;
  }
  assert.equal(state,"paused");
  assert.equal(run("jobs","cancel",id).status,0);
  await done;
  const row=JSON.parse(run("jobs","status",id).stdout);
  assert.deepEqual([row.state,row.turns,row.tokens,row.missing_usage],["cancelled",0,0,0]);
});

function fixture(t,mode="job-gate") {
  const f=cli(t);
  Object.assign(f.env,{FAKE_CODEX:mode,TRACE:f.path("trace"),LUNA_MAX_WORKERS:"1",
    NODE_OPTIONS:"--import="+pathToFileURL(resolve("test/mock-codex.mjs")).href});
  const flow={source:"a.csv",column:"text",output:"result.jsonl",steps:[{filter:{condition:"OK?"}}]};
  const manifest=f.write("flow.json",JSON.stringify(flow));
  f.write("a.csv","text\n"+("x".repeat(20000)+"\n").repeat(16));
  function command(...args) {
    const r=f.run("jobs",...args);
    assert.equal(r.status,0,r.stderr);
    return JSON.parse(r.stdout);
  }
  return {...f,manifest,flow,command,turns:()=>existsSync(f.env.TRACE)?f.read("trace").trim().split("\n").length:0};
}
async function until(check) {
  for (let i=0;i<400;i++) {
    const value=await check();
    if (value) return value;
    await delay(25);
  }
  assert.fail("Timed out waiting for job transition");
}
function waitState(f,id,state) {
  return until(async()=>{
    const row=await metadataIO(()=>latest(f.path(".lev/jobs/"+id+"/state")));
    if (row.state===state) return row;
    assert.ok(!["failed","cancelled","completed"].includes(row.state),JSON.stringify(row));
  });
}

for (const action of ["pause","cancel"]) test(action+" blocks queued batches inside a single stage",async t=>{
  const f=fixture(t);
  const {id}=f.command("submit",f.manifest);
  await until(f.turns);
  f.command(action,id);
  f.write("trace.release","");
  const state=await waitState(f,id,action==="pause"?"paused":"cancelled");
  assert.equal(state.turns,1);
  assert.equal(state.tokens,22);
  assert.equal(state.written,0);
  assert.equal(existsSync(f.path("result.jsonl")),false);
  assert.equal(f.turns(),1);
  if (action==="pause") {
    f.command("resume",id);
    const done=await waitState(f,id,"completed");
    assert.equal(done.written,16);
    assert.equal(f.turns(),3);
  }
});

test("only one runner claims an interrupted launch, even with concurrent resumes",async t=>{
  const f=fixture(t);
  const id=randomUUID(), dir=".lev/jobs/"+id;
  mkdirSync(f.path(dir),{recursive:true});
  f.write(dir+"/workflow",JSON.stringify(workflow(f.flow,f.env.HOME)));
  f.write(dir+"/state",JSON.stringify({id,state:"queued",generation:"old",updated:0})+"\n");
  f.write(dir+"/launch",String(process.pid));
  assert.equal(f.run("jobs","resume",id).status,1);
  assert.equal(f.read(dir+"/launch"),String(process.pid));
  const dead=spawn(process.execPath,["-e",""],{windowsHide:true});
  await once(dead,"exit");
  f.write(dir+"/launch",String(dead.pid));
  mkdirSync(f.path(dir+"/transition"));
  f.write(dir+"/transition/"+dead.pid+"-"+randomUUID(),"");
  const resume=()=>promisify(execFile)(process.execPath,["src/cli.mjs","jobs","resume",id],
    {env:f.env,windowsHide:true,timeout:15000});
  const results=await Promise.allSettled([resume(),resume()]);
  assert.equal(results.filter(r=>r.status==="fulfilled" && JSON.parse(r.value.stdout).state==="queued").length,1);
  await until(f.turns);
  f.write("trace.release","");
  await waitState(f,id,"completed");
  assert.equal(f.turns(),3);
  assert.equal(f.read(dir+"/state").split("\n").filter(line=>line.includes('"state":"queued"')).length,2);
  assert.equal(existsSync(f.path(dir+"/launch")),false);
});

test("failed jobs distinguish billed, unmetered and pre-submission failures",async t=>{
  for (const [mode,turns,tokens,missing] of [["ok",1,22,0],["no-meter",1,0,1],["provider",0,0,0]]) {
    const f=fixture(t,mode);
    f.write("a.csv","text\nbad\n");
    const {id}=f.command("submit",f.manifest);
    const row=await waitState(f,id,"failed");
    assert.deepEqual([row.failures,row.turns,row.tokens,row.missing_usage,row.busy],[1,turns,tokens,missing,0]);
  }
});

test("local validation failure before inference records known zero usage",async t=>{
  const f=fixture(t);
  f.write("result.jsonl","existing");
  const {id}=f.command("submit",f.manifest);
  const row=await waitState(f,id,"failed");
  assert.deepEqual([row.turns,row.tokens,row.missing_usage,row.failures],[0,0,0,0]);
  assert.equal(f.turns(),0);
  assert.equal(f.read("result.jsonl"),"existing");
});

test("a locked empty transition directory does not invalidate an acknowledged request",t=>{
  const f=fixture(t,"job-rmdir");
  const id=randomUUID(), dir=".lev/jobs/"+id;
  mkdirSync(f.path(dir),{recursive:true});
  f.write(dir+"/state",JSON.stringify({id,state:"running",pid:process.pid})+"\n");
  f.write(dir+"/control",'"run"\n');
  assert.equal(f.command("pause",id).requested,"pause");
  assert.ok(f.read("trace").trim().split("\n").length>1);
  assert.equal(f.read(dir+"/control").match(/"pause"/g).length,1);
  f.env.FAKE_CODEX="ok";
  assert.equal(f.command("resume",id).requested,"resume");
});

test("a slot returning from a control check skips dispatch after sibling failure",async()=>{
  const wait=Promise.withResolvers();
  let checks=0,turns=0;
  const worker={async run(){
    turns++;
    setImmediate(wait.resolve);
    throw Error("first worker failed");
  }};
  const group=[{choices:["yes","no"]}];
  await assert.rejects(executeJobs([group,group],[worker,worker],{
    beforeBatch:()=>++checks===2 ? wait.promise : undefined,
  }),/first worker failed/);
  assert.equal(checks,2);
  assert.equal(turns,1);
});

async function pauseWithOneActive(t,fail=false) {
  const f=fixture(t);
  f.env.LUNA_MAX_WORKERS="2";
  const texts=Array.from({length:16},(_,i)=>
    (i===6 ? (fail?"held-fail":"held-ok") : "").padEnd(20000,"x"));
  f.write("a.csv","text\n"+texts.join("\n")+"\n");
  const {id}=f.command("submit",f.manifest);
  await until(()=>f.turns()===2);
  f.command("pause",id);
  f.write("trace.release","");
  const paused=await waitState(f,id,"paused");
  assert.equal(paused.busy,1);
  return {f,id};
}

test("a worker finishing during a paused report refreshes usage without resume",async t=>{
  const {f,id}=await pauseWithOneActive(t);
  f.write("trace.second","");
  const row=await until(async()=>{
    const state=await latest(f.path(".lev/jobs/"+id+"/state"));
    return state.state==="paused" && state.busy===0 && state;
  });
  assert.deepEqual([row.turns,row.tokens],[2,44]);
  f.command("cancel",id);
  await waitState(f,id,"cancelled");
});

test("cancelling a paused job does not restart running heartbeats during drain",async t=>{
  const {f,id}=await pauseWithOneActive(t);
  f.command("cancel",id);
  await delay(2100);
  f.write("trace.second","");
  await waitState(f,id,"cancelled");
  const journal=f.read(".lev/jobs/"+id+"/state");
  assert.doesNotMatch(journal.slice(journal.indexOf('"state":"paused"')),/"state":"running"/);
  assert.equal(f.turns(),2);
});

test("a failed active turn releases a paused sibling without another model request",async t=>{
  const {f,id}=await pauseWithOneActive(t,true);
  f.write("trace.second","");
  const row=await waitState(f,id,"failed");
  assert.equal(row.failures,1);
  assert.equal(f.turns(),2);
  assert.equal(existsSync(f.path("result.jsonl")),false);
});

test("a paused pool drains both active turns and blocks later slots",async t=>{
  const f=fixture(t);
  f.env.LUNA_MAX_WORKERS="2";
  const {id}=f.command("submit",f.manifest);
  await until(()=>f.turns()===2);
  f.command("pause",id);
  f.write("trace.release","");
  await waitState(f,id,"paused");
  f.command("cancel",id);
  const row=await waitState(f,id,"cancelled");
  assert.equal(row.turns,2);
  assert.equal(row.tokens,44);
  assert.equal(row.failures,0);
  assert.equal(f.turns(),2);
});

test("stale running heartbeat marks job interrupted even if PID is alive, while paused stays paused", t => {
  const f = cli(t);
  const old = Date.now() - 60000;
  for (const [state, expected, uncertain] of [
    ["running", "interrupted", true],
    ["paused", "paused", undefined],
  ]) {
    const id = randomUUID(), dir = ".lev/jobs/" + id;
    mkdirSync(f.path(dir), { recursive: true });
    f.write(dir + "/state", JSON.stringify({ id, state, pid: process.pid, updated: old }) + "\n");
    const r = f.run("jobs", "status", id);
    assert.equal(r.status, 0, r.stderr);
    const row = JSON.parse(r.stdout);
    assert.equal(row.state, expected);
    assert.equal(row.usage_uncertain, uncertain);
  }
});
