import test from "node:test";
import assert from "node:assert/strict";
import { cli } from "./command-helper.mjs";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

test("detached job reaches a terminal state and refuses invalid IDs",async t=>{
  const {run,env,write,read}=cli(t);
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
  for(let i=0;i<40;i++) {
    await delay(150);
    const response=run("jobs","status",id);
    assert.equal(response.status,0,response.stderr);
    row=JSON.parse(response.stdout);
    if (!["queued","running"].includes(row.state)) break;
  }
  assert.equal(row.state,"completed",JSON.stringify(row));
  assert.equal(JSON.parse(read("out.jsonl")).row.text,"hello");
  assert.equal(run("jobs","pause",id).status,1);
  assert.equal(run("jobs","status","../bad").status,1);
  assert.equal(JSON.parse(run("jobs","list").stdout)[0].id,id);
});
