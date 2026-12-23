import test from "node:test";
import assert from "node:assert/strict";
import { serve, snapshot } from "../src/command-dashboard.mjs";
import { cli } from "./command-helper.mjs";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, appendFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { pipelineTally } from "../src/command-pipeline.mjs";
import { counters, localDate } from "../src/stats.mjs";
import { usageReader } from "../src/dashboard-usage.mjs";
import { normalize, reportReader } from "../src/command-benchmarks.mjs";
test("dashboard is loopback only, read-only and excludes sensitive job details", async t=>{
  const {server,url}=await serve(async()=>[{id:"one",state:"completed",tokens:42,
    busy:2,source:"secret",question:"secret",reason:"secret"}]);
  t.after(()=>server.close());
  assert.equal(server.address().address,"127.0.0.1");
  assert.equal((await fetch(new URL("/",url))).status,404);
  assert.equal((await fetch(url,{method:"POST"})).status,404);
  assert.equal((await fetch(url,{headers:{Origin:"https://example.org"}})).status,404);
  assert.equal((await fetch(url+"overview",{method:"POST"})).status,404);
  assert.equal((await fetch(url+"overview",{headers:{Origin:"https://example.org"}})).status,404);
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

function record(extra = {}) {
  return { ...Object.fromEntries(counters.map(k=>[k,0])), date:localDate(), project:"private",
    calls:1, input_tokens:17, cached_input_tokens:5, output_tokens:4, completed_items:3, ...extra };
}

test("overview isolates reader failures, redacts private fields and expires abandoned calls",async t=>{
  const f=cli(t), active=f.path("active");
  mkdirSync(active);
  const now=Date.now();
  for (const age of [0,20000]) f.write("active/"+randomUUID()+".json",JSON.stringify(record({
    started:now-30000,updated:now-age,source:"cli",method:"judge",tier:"priority",question:"private"
  })));
  const history=f.write("log",JSON.stringify(record({source:"private",method:"private",tier:"private"}))+"\n");
  const {server,url}=await serve(()=>{throw Error("private");},{active,history,benchmarks:f.path("none")});
  t.after(()=>server.close());
  const response=await fetch(url+"overview");
  assert.equal(response.headers.get("cache-control"),"no-store");
  const body=await response.json();
  assert.doesNotMatch(JSON.stringify(body),/private/);
  assert.equal(body.jobs,null);
  assert.deepEqual(body.benchmarks,{reports:[],invalid:0});
  assert.equal(body.active.length,1);
  assert.equal(body.active[0].tier,"priority");
  const [row]=body.usage.recent;
  assert.deepEqual([row.source,row.method,row.tier,row.started],["legacy","unknown","default",null]);
});

test("usage summarizes the last 30 local dates and keeps bounded recent history across appends",async t=>{
  const f=cli(t), read=usageReader(f.path("log"));
  const initial=await read();
  assert.equal(initial.dates.length,30);
  assert.equal(initial.dates.at(-1),localDate());
  assert.deepEqual(initial.daily,[]);
  const row=record({source:"mcp",method:"batch_judge"});
  const path=f.write("log",(JSON.stringify(row)+"\n").repeat(105)+
    JSON.stringify(record({date:"2000-01-01"}))+"\nbroken\n"+
    JSON.stringify(record({input_tokens:Number.MAX_SAFE_INTEGER}))+"\n");
  const summary=await read();
  assert.equal(summary.invalid,2);
  assert.equal(summary.recent.length,100);
  assert.deepEqual(summary.daily.map(r=>[r.calls,r.completed_items,r.cached_input_tokens]),[[105,315,525]]);
  appendFileSync(path,JSON.stringify(record({source:"cli",tier:"standard"}))+"\n");
  const updated=await read();
  assert.equal(updated.daily.length,2);
  assert.equal(updated.recent[0].source,"cli");
  assert.equal(updated.recent.length,100);
});

test("opted-in CLI judgments identify their source without saving inputs",async t=>{
  const f=cli(t);
  f.env.LUNA_STATS="1";
  const input=f.write("input.csv","text\nprivate");
  const result=f.run("judge",input,"--column","text","--question","Private?","--output",f.path("out.csv"));
  assert.equal(result.status,0,result.stderr);
  const log=f.read(".lev/usage.jsonl");
  assert.doesNotMatch(log,/private/i);
  const row=JSON.parse(log);
  assert.deepEqual([row.source,row.method,row.tier,row.completed_items],["cli","judge","standard",1]);
});

test("live calls publish counters, hide project names and clear their file when a call fails",t=>{
  const f=cli(t);
  const script=`
    import {track,activeDir} from "./src/stats.mjs";
    import {activeCalls} from "./src/dashboard-usage.mjs";
    import {readFileSync,readdirSync} from "node:fs";
    import {setTimeout as delay} from "node:timers/promises";
    try {
      await track({config:{source:"mcp",method:"batch_rank"}}, async opts=>{
        opts.record({size:5});
        await delay(1200);
        console.log(readFileSync(activeDir+"/"+readdirSync(activeDir)[0],"utf8"));
        console.log(JSON.stringify(await activeCalls()));
        throw Error("stop");
      });
    } catch (error) { if (error.message !== "stop") throw error; }
  `;
  const r=spawnSync(process.execPath,["--input-type=module","-e",script],{
    env:{...f.env,LUNA_STATS:"1",LUNA_PROJECT:"private"},encoding:"utf8",timeout:10000});
  assert.equal(r.status,0,r.stderr);
  assert.doesNotMatch(r.stdout,/private/);
  const [snapshot,[call]]=r.stdout.trim().split(/\r?\n/).map(s=>JSON.parse(s));
  assert.equal(snapshot.method,"batch_rank");
  assert.equal(call.completed_items,5);
  assert.deepEqual(readdirSync(f.path(".lev/active")),[]);
  assert.equal(JSON.parse(f.read(".lev/usage.jsonl")).failed_calls,1);
});

const trial={limit:10,items:100,correct:81,seconds:10,input_tokens:1200,output_tokens:100,
  meteringComplete:true,error:null,question:"private"};
const pair={workers:10,verdict:"review",pairs:2,dataset_sha256:"a".repeat(64),wall_items_per_second:5,
  trials:["baseline","candidate","candidate","baseline"].map((role,i)=>({
    ...trial,role,pair:Math.floor(i/2)+1,seconds:[10,9,11,30][i]
  }))};

test("imports only measurements, deduplicates reports and uses median call duration per build",async t=>{
  const f=cli(t);
  const file=f.write("report.json",JSON.stringify({meta:{started_utc:"2026-01-07T00:00:00Z"},report:pair}));
  const root=f.path(".lev/benchmarks"), read=reportReader(root);
  assert.deepEqual((await read()).reports,[]);
  for (const expected of [true,false]) {
    const r=f.run("benchmarks","import",file,"--source","colab");
    assert.equal(r.status,0,r.stderr);
    assert.equal(JSON.parse(r.stdout).imported,expected);
  }
  const [name]=readdirSync(root);
  assert.doesNotMatch(f.read(".lev/benchmarks/"+name),/private|question/);
  const {reports:[report]}=await read();
  assert.equal(report.source,"colab");
  assert.equal(report.at,Date.parse("2026-01-07T00:00:00Z"));
  assert.equal(report.dataset,"aaaaaaaa");
  assert.equal(report.wall,5);
  assert.equal(report.baseline.rate,5);
  assert.deepEqual(report.candidate,{items:200,correct:162,tokens:2600,rate:10,seconds:[9,11]});
  f.write(".lev/benchmarks/"+name,JSON.stringify({source:"private"}));
  assert.deepEqual(await read(),{reports:[],invalid:1});
});

test("single reports support both runners and reject incomplete trials and inconsistent pairs",()=>{
  const js={items:10,correct:9,seconds:3,input:30,output:10,workerLimit:5,meteringComplete:true};
  for (const result of [trial,js]) {
    const report=normalize(result,"local",100);
    assert.equal(report.verdict,"single");
    assert.equal(report.trials[0].input_tokens,result.input??result.input_tokens);
  }
  for (const result of [{...trial,correct:101},{...trial,meteringComplete:false},
    {...trial,seconds:0},{...pair,verdict:"incomplete"},{...pair,pairs:3},
    {...pair,trials:pair.trials.map(t=>({...t,role:"baseline"}))},
    {...pair,trials:pair.trials.map((t,i)=>i?t:{...t,items:90})}])
    assert.throws(()=>normalize(result,"local",100));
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
