import test from "node:test";
import assert from "node:assert/strict";
import { cli } from "./command-helper.mjs";
import { mkdirSync } from "node:fs";
test("search shortlists locally and emits source line numbers",t=>{
  const {env,write,run,path} = cli(t);
  write("a.js","let x = 1;\n".repeat(24)+"retry a payment");
  mkdirSync(path("node_modules"));
  write("node_modules/h.js","payment retry");
  write("secrets.js","payment retry");
  const args = ["search",env.HOME,"payment retry","--candidates","1"];
  const dry = run(...args,"--dry-run");
  assert.equal(dry.stderr,"");
  assert.equal(JSON.parse(dry.stdout).candidates[0].line,25);
  const r = run(...args);
  assert.equal(r.status,0,r.stderr);
  assert.equal(JSON.parse(r.stdout).matches[0].file,"a.js");
});

import { prepare } from "../src/operation-search.mjs";
import { invoke } from "./operation-helper.mjs";
test("semantic_search orders supplied passages and excludes irrelevant results",t=>{
  const args={items:["a","b","c"],query:"Topic?",top_k:2};
  assert.deepEqual(prepare(args).finish(["2","0","7"]),[{index:2,score:7},{index:0,score:2}]);
  assert.deepEqual(invoke(t,"semantic_search",args).structuredContent.matches,
    [{index:0,score:10},{index:1,score:10}]);
  assert.throws(()=>prepare({...args,source:"untrusted"}));
});
