import test from "node:test";
import assert from "node:assert/strict";
import { cli } from "./command-helper.mjs";
test("immutable templates can be pinned and reused", t => {
  const { run, path, write, read } = cli(t);
  const create = choices => run("template","create","movie",write("t.json",
    JSON.stringify({column:"text",question:"Good?",choices})));
  assert.equal(JSON.parse(create(["keep","drop"]).stdout).id,"movie@1");
  assert.equal(JSON.parse(create(["x","y"]).stdout).id,"movie@2");
  assert.equal(JSON.parse(run("template","show","movie").stdout).choices[0],"x");
  assert.equal(run("template","show","../movie").status,1);
  const r = run("template","run","movie@1",write("x.csv","text\nA"),path("out.csv"));
  assert.equal(r.status,0,r.stderr);
  assert.match(read("out.csv"),/A,keep/);
});
