import test from "node:test";
import assert from "node:assert/strict";
import { cli } from "./command-helper.mjs";
import { mkdirSync } from "node:fs";
import { checkOperationOutput } from "../src/limits.mjs";

test("search skips hidden roots and sensitive folders and short queries use literal matches", t => {
  const { env, write, run, path } = cli(t);
  for (const dir of [".hidden", "credentials", "tokens"]) {
    mkdirSync(path(dir));
    write(dir + "/a.md", "AI secret");
    const r = run("search", path(dir), "AI");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { matches: [] });
    assert.equal(r.stderr, "");
  }
  write("a.txt", "first");
  write("b.txt", "AI");
  write("tokens.txt", "AI secret");
  write("tokenizer.js", "third");
  const dry = run("search", env.HOME, "ai", "--dry-run");
  assert.deepEqual(JSON.parse(dry.stdout).candidates.map(c => [c.file, c.hits]),
    [["b.txt", 1], ["a.txt", 0], ["tokenizer.js", 0]]);
  assert.deepEqual(JSON.parse(run("search", path("tokens.txt"), "AI", "--dry-run").stdout),
    { candidates: [] });
  const missing = run("search", env.HOME, "--dry-run");
  assert.equal(missing.status, 1);
  assert.doesNotMatch(missing.stderr, /input_tokens/);
});
test("search reports invalid worker settings only when scoring is needed", t => {
  const { env, write, run } = cli(t);
  env.LUNA_MAX_WORKERS = "bogus";
  const args = ["search", write("a.txt", "payment"), "payment"];
  const dry = run(...args, "--dry-run");
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).candidates.length, 1);
  const result = run(...args);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Set LUNA_MAX_WORKERS to an integer from 1 to 50/);
  assert.doesNotMatch(result.stderr, /lev doctor|input_tokens/);
});

test("search shortlists locally and emits source line numbers",t=>{
  const {env,write,run,path} = cli(t);
  write("a.js","let x = 1;\n".repeat(24)+"retry a payment");
  mkdirSync(path("node_modules"));
  write("node_modules/h.js","payment retry");
  mkdirSync(path("venv"));
  write("venv/h.py","payment retry");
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
  const plan = prepare({query:"?", items:Array(10000).fill("text"), top_k:500});
  assert.deepEqual(plan.replyBound, {count:500, largest:{index:9999,score:10}});
  checkOperationOutput(plan);
  assert.equal(prepare({query:"?",items:["a"]}).replyBound.count,1);
});
