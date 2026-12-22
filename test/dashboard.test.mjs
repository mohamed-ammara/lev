import test from "node:test";
import assert from "node:assert/strict";
import { serve, snapshot } from "../src/command-dashboard.mjs";
import { cli } from "./command-helper.mjs";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { pipelineTally } from "../src/command-pipeline.mjs";
test("dashboard is loopback only, read-only and excludes sensitive job details", async t=>{
  const {server,url}=await serve(async()=>[{id:"one",state:"completed",tokens:42,
    busy:2,source:"secret",question:"secret",reason:"secret"}]);
  t.after(()=>server.close());
  assert.equal(server.address().address,"127.0.0.1");
  assert.equal((await fetch(new URL("/",url))).status,404);
  assert.equal((await fetch(url,{method:"POST"})).status,404);
  assert.equal((await fetch(url,{headers:{Origin:"https://example.org"}})).status,404);
  const html=await (await fetch(url)).text();
  assert.match(html,/Job history/);
  new Function(html.match(/<script>([\s\S]+)<\/script>/)[1]);
  const response=await fetch(url+"jobs");
  assert.equal(response.headers.get("cache-control"),"no-store");
  const data=await response.json();
  assert.equal(data[0].tokens,42);
  assert.equal(data[0].busy,0);
  assert.doesNotMatch(JSON.stringify(data),/secret/);
});

test("the monitor separates missing telemetry from measured failures and local errors",()=>{
  const failed={state:"failed",failures:1,turns:1,tokens:22,missing_usage:0};
  const rows=snapshot([failed,{...failed,tokens:0,missing_usage:1},
    {...failed,turns:0,tokens:0},{...failed,state:"interrupted"},
    {...failed,tokens:-1},{state:"failed",id:"secret",reason:"secret"}]);
  assert.deepEqual(rows.map(row=>row.incomplete),[false,true,false,true,true,true]);
  assert.equal(rows[0].tokens,22);
  assert.doesNotMatch(JSON.stringify(rows),/secret/);
});

test("an interrupted runner stays flagged after cancellation without inventing usage",async t=>{
  const f=cli(t);
  const dead=spawn(process.execPath,["-e",""],{windowsHide:true});
  await once(dead,"exit");
  const id=randomUUID(), dir=".lev/jobs/"+id;
  mkdirSync(f.path(dir),{recursive:true});
  f.write(dir+"/state",JSON.stringify({id,state:"running",pid:dead.pid,...pipelineTally(2),
    turns:1,tokens:22,busy:1,updated:Date.now()})+"\n");
  for (const [action,state] of [["status","interrupted"],["cancel","cancelled"],["status","cancelled"]]) {
    const result=f.run("jobs",action,id);
    assert.equal(result.status,0,result.stderr);
    const [row]=snapshot([JSON.parse(result.stdout)]);
    assert.deepEqual([row.state,row.incomplete,row.turns,row.tokens,row.missing_usage,row.busy],
      [state,true,1,22,0,0]);
  }
});

test("pre-inference cancellations and local failures display a complete zero",()=>{
  const rows=snapshot(["cancelled","failed"].map(state=>({state,...pipelineTally()})));
  assert.deepEqual(rows.map(row=>[row.incomplete,row.tokens,row.turns]),[[false,0,0],[false,0,0]]);
});
