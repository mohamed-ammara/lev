import test from "node:test";
import assert from "node:assert/strict";
import { cli } from "./command-helper.mjs";
test("estimate stays offline until calibration is requested", t => {
  const {write,run}=cli(t);
  const input = write("a.csv","text\nfirst\nsecond");
  const spec = write("q.json",JSON.stringify({column:"text",question:"Ok?"}));
  assert.equal(run("template","create","q",spec).status,0);
  const args = ["estimate",input,"--template","q"];
  const r = run(...args);
  assert.equal(r.status,0,r.stderr);
  assert.equal(r.stderr,"");
  assert.equal(JSON.parse(r.stdout).rows,2);
  const sampled = run(...args,"--sample","1");
  assert.equal(sampled.status,0,sampled.stderr);
  assert.equal(JSON.parse(sampled.stdout).estimated_tokens,44);
  assert.equal(run(...args,"--sample","0").status,1);
});
