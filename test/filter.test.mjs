import test from "node:test";
import assert from "node:assert/strict";
import { cli } from "./command-helper.mjs";
import { filterBlock } from "../src/file-judge.mjs";
import { checkOperationOutput } from "../src/limits.mjs";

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
test("single-column CSV preserves quoted empty fields across two filter passes", t => {
  const { env, run, write, path, read } = cli(t);
  env.LUNA_METER = "0";
  let input = write("in.csv", 'text\n""\ntext2\n');
  for (const name of ["first.csv", "second.csv"]) {
    const r = run("filter", input, "--column", "text", "--question", "Keep?", "--output", path(name));
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { rows: 2, matches: 2 });
    assert.doesNotMatch(r.stderr, /input_tokens/);
    assert.equal(read(name), 'text\r\n""\r\ntext2\r\n');
    input = path(name);
  }
});

test("file commands validate metering before work and keep stats available", t => {
  const { env, run, write, path } = cli(t);
  const input = write("in.jsonl", '{"text":"one"}');
  env.LUNA_METER = "invalid";
  for (const name of ["judge", "filter"]) {
    assert.equal(run(name, "--help").status, 0);
    const extra = run(name, "--help", "extra");
    assert.equal(extra.status, 1);
    assert.match(extra.stderr, /Unexpected arguments/);
    const r = run(name, input, "--column", "text", "--question", "Keep?", "--output", path("out.jsonl"));
    assert.equal(r.status, 1);
    assert.match(r.stderr, /LUNA_METER/);
  }
  assert.equal(JSON.parse(run("stats", "all").stdout).totals.calls, 0);
});

test("MCP filtering returns only matching indices",t=>{
  const args={condition:"Relevant?",items:["one","two"]};
  assert.deepEqual(prepare(args).finish(["no","yes"]),[1]);
  assert.deepEqual(invoke(t,"batch_filter",args).structuredContent.indices,[0,1]);
  assert.throws(()=>prepare({...args,source:"untrusted"}));
  const plan = prepare({ condition: "?", items: Array(10000).fill("x") });
  assert.deepEqual(plan.replyBound, { count: 10000, largest: 9999 });
  checkOperationOutput(plan);
});
