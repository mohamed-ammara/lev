import test from "node:test";
import assert from "node:assert/strict";
import { cli } from "./command-helper.mjs";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { latest, metadataIO } from "../src/command-jobs.mjs";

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
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";

test("detached job reaches a terminal state and refuses invalid IDs",async t=>{
  const {run,env,write,read,path}=cli(t);
  // Pass the mock preload through to the detached Node process too.
  env.NODE_OPTIONS="--import="+pathToFileURL(resolve("test/mock-codex.mjs")).href;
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
  assert.equal(JSON.parse(run("jobs","status",id).stdout).state,"cancelled");
});
