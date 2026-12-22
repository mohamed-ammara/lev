import test from "node:test";
import assert from "node:assert/strict";
import { cli } from "./command-helper.mjs";
import { workflow } from "../src/command-pipeline.mjs";
import { existsSync, readdirSync, appendFileSync, readFileSync, statSync } from "node:fs";
test("pipeline validates before work, checkpoints and ranks globally", t=>{
  const {run,write,read,env}=cli(t);
  const data={source:"a.csv",column:"text",checkpoint:"cache",steps:[
    {filter:{condition:"Keep?"}},{evaluate:{criteria:["Original?"]}},
    {rank:{condition:"Quality?",top_k:1}}],output:"p.jsonl"};
  write("a.csv","text\none\ntwo\n");
  const go=()=>run("pipeline",write("flow.json",JSON.stringify(data)));
  const r=go();
  assert.equal(r.status,0,r.stderr);
  assert.equal(JSON.parse(r.stdout).written,1);
  const result=JSON.parse(read("p.jsonl"));
  assert.equal(result.row.text,"one");
  assert.equal(result.evaluation["Original?"],"yes");
  assert.equal(go().status,1);
  data.output="second.jsonl";
  assert.equal(JSON.parse(go().stdout).checkpoint_hits,6);
  data.steps.reverse();
  assert.throws(()=>workflow(data,env.HOME));
});

test("cached and partly cached stages share one budget without phantom turns", t=>{
  const {run,write,path,env}=cli(t);
  env.LUNA_CACHE_DIR=path("results");
  const flow={source:"a.csv",column:"text",output:"first.jsonl",
    steps:[{filter:{condition:"Keep?"}}]};
  const go=()=>{
    const r=run("pipeline",write("flow.json",JSON.stringify(flow)));
    assert.equal(r.status,0,r.stderr);
    return JSON.parse(r.stdout);
  };
  write("a.csv","text\none\ntwo\n");
  assert.equal(go().tokens,22);
  flow.steps.push({evaluate:{criteria:["Good?"]}});
  flow.max_tokens=1;
  flow.output="second.jsonl";
  const second=go();
  assert.deepEqual([second.turns,second.tokens,second.missing_usage],[1,22,0]);
  flow.output="third.jsonl";
  const third=go();
  assert.deepEqual([third.turns,third.tokens,third.missing_usage],[0,0,0]);
  write("a.csv","text\none\ntwo\nthree\n");
  flow.output="fourth.jsonl";
  flow.max_tokens=23;
  const fourth=go();
  assert.deepEqual([fourth.turns,fourth.tokens,fourth.missing_usage],[2,44,0]);
});

test("budget stops inside a stage after one charged or unmetered turn", t=>{
  const {run,write,path,env}=cli(t);
  write("a.csv","text\n"+("x".repeat(30000)+"\n").repeat(12));
  for (const [mode,max_tokens,message] of [
    ["ok",1,/Token budget reached/],["no-meter",5000,/without token usage/],
  ]) {
    env.FAKE_CODEX=mode;
    const r=run("pipeline",write("flow.json",JSON.stringify({source:"a.csv",column:"text",
      output:"out.jsonl",max_tokens,steps:[{filter:{condition:"Keep?"}}]})));
    assert.equal(r.status,1);
    assert.match(r.stderr,message);
    assert.equal((r.stderr.match(/"input_tokens"/g)||[]).length,mode==="ok"?1:0);
    assert.equal(existsSync(path("out.jsonl")),false);
  }
});

test("wide ranked rows survive chunk boundaries on a small heap and leave no spool", t=>{
  const {run,write,path,env}=cli(t);
  const source=write("wide.jsonl","");
  for (let i=0;i<64;i++)
    appendFileSync(source,JSON.stringify({text:"row"+i,payload:"x".repeat(900000)+"é"})+"\n");
  env.NODE_OPTIONS="--max-old-space-size=48";
  const r=run("pipeline",write("flow.json",JSON.stringify({source:"wide.jsonl",column:"text",
    output:"top.jsonl",steps:[{rank:{condition:"Quality?",top_k:60}}]})));
  assert.equal(r.status,0,r.stderr);
  assert.equal(JSON.parse(r.stdout).written,60);
  assert.deepEqual(readdirSync(env.HOME).filter(f=>f.startsWith("top.")),["top.jsonl"]);
  const {size}=statSync(path("top.jsonl"));
  assert.ok(size>60*900000);
  const lines=readFileSync(path("top.jsonl"),"utf8").trimEnd().split("\n");
  assert.equal(JSON.parse(lines[59]).row.text,"row59");
  assert.equal(JSON.parse(lines[59]).row.payload.at(-1),"é");
});
