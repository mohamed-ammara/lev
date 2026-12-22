import test from "node:test";
import assert from "node:assert/strict";
import { serve, snapshot } from "../src/command-dashboard.mjs";
test("dashboard is loopback only, read-only and excludes sensitive job details", async t=>{
  const {server,url}=await serve(async()=>[{id:"one",state:"completed",tokens:42,
    busy:2,source:"secret",question:"secret",reason:"secret"}]);
  t.after(()=>server.close());
  assert.equal(server.address().address,"127.0.0.1");
  assert.equal((await fetch(new URL("/",url))).status,404);
  assert.equal((await fetch(url,{method:"POST"})).status,404);
  assert.equal((await fetch(url,{headers:{Origin:"https://example.org"}})).status,404);
  const html=await (await fetch(url)).text();
  assert.match(html,/Job history/);
  new Function(html.match(/<script>([\s\S]+)<\/script>/)[1]);
  const response=await fetch(url+"jobs");
  assert.equal(response.headers.get("cache-control"),"no-store");
  const data=await response.json();
  assert.equal(data[0].tokens,42);
  assert.equal(data[0].busy,0);
  assert.doesNotMatch(JSON.stringify(data),/secret/);
});

test("the monitor separates missing telemetry from measured failures and local errors",()=>{
  const failed={state:"failed",failures:1,turns:1,tokens:22,missing_usage:0};
  const rows=snapshot([failed,{...failed,tokens:0,missing_usage:1},
    {...failed,turns:0,tokens:0},{...failed,state:"interrupted"},
    {...failed,tokens:-1},{state:"failed",id:"secret",reason:"secret"}]);
  assert.deepEqual(rows.map(row=>row.incomplete),[false,true,false,true,true,true]);
  assert.equal(rows[0].tokens,22);
  assert.doesNotMatch(JSON.stringify(rows),/secret/);
});
