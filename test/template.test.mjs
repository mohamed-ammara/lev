import test from "node:test";
import assert from "node:assert/strict";
import { cli } from "./command-helper.mjs";
import { existsSync } from "node:fs";

test("template reads and rejected definitions leave no files or private paths", t => {
  const { run, path, write } = cli(t);
  assert.deepEqual(JSON.parse(run("template", "list").stdout), []);
  for (const ref of ["missing", "missing@1"]) {
    const r = run("template", "show", ref);
    assert.equal(r.status, 1);
    assert.equal(r.stderr.trim(), "Lev: Unknown template");
  }
  const choices = Array.from({ length: 80 }, (_, i) => "x".repeat(204) + i);
  const file = write("big.json", JSON.stringify({ column: "text", question: "Ok?", choices }));
  const result = run("template", "create", "oversized", file);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /encoded text or choice budget/);
  assert.equal(existsSync(path(".lev/templates")), false);
});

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
  assert.deepEqual(JSON.parse(run("template","list").stdout), ["movie@1","movie@2"]);
  assert.equal(run("template","show","movie@1","").status,1);
  const bad = Buffer.from('{"column":"text","question":"private?"}');
  bad[bad.indexOf("private")] = 255;
  const invalid = run("template","create","movie",write("bad.json",bad));
  assert.equal(invalid.status,1);
  assert.doesNotMatch(invalid.stderr,/private/);
  assert.equal(JSON.parse(run("template","show","movie").stdout).choices[0],"x");
});
