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
