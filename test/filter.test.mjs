import test from "node:test";
import assert from "node:assert/strict";
import { cli } from "./command-helper.mjs";
import { filterBlock } from "../src/file-judge.mjs";

test("filter preserves all columns and drops negatives", t => {
  assert.deepEqual(filterBlock(["a","b","c"], ["no","yes","no"]), ["b"]);
  assert.deepEqual(filterBlock(["a"], ["no"]), []);
  const { run, write, read, path } = cli(t);
  const file = write("in.json", JSON.stringify([{ text:"a", id:2, label:"old" }]));
  const r = run("filter", file, "--column", "text", "--question", "Relevant?", "--output", path("out.json"));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(read("out.json")), JSON.parse(read("in.json")));
  assert.deepEqual(JSON.parse(r.stdout), { rows:1, matches:1 });
});

import { prepare } from "../src/operation-filter.mjs";
import { invoke } from "./operation-helper.mjs";
test("MCP filtering returns only matching indices",t=>{
  const args={condition:"Relevant?",items:["one","two"]};
  assert.deepEqual(prepare(args).finish(["no","yes"]),[1]);
  assert.deepEqual(invoke(t,"batch_filter",args).structuredContent.indices,[0,1]);
  assert.throws(()=>prepare({...args,source:"untrusted"}));
});
