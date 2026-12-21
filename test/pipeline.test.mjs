import test from "node:test";
import assert from "node:assert/strict";
import { cli } from "./command-helper.mjs";
import { workflow } from "../src/command-pipeline.mjs";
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
