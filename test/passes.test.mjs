import test from "node:test";
import assert from "node:assert/strict";
import { passes } from "../src/passes.mjs";

const rows = [{ text: "x", question: "?", choices: ["yes", "no"] }];
const repeat = passes(async run => [await run(rows), await run(rows)]);

test("passes share one recovery attempt and preserve cumulative progress", async () => {
  const progress = [];
  let turns = 0;
  const worker = {
    async run(group, meter, config, signal, attempt) {
      assert.equal(config.bypassCache, true);
      if (++turns === 2) return '["yes"]';
      Object.assign(attempt, { phase: "initialize", deadline: performance.now() + 30000, retryable: true });
      throw Error("startup failure");
    },
  };
  await assert.rejects(repeat([rows], [worker], { config: {}, progress: n => progress.push(n) }), /startup failure/);
  assert.equal(turns, 3);
  assert.deepEqual(progress, [1]);
});

test("pass boundaries respect cancellation and never reset progress", async () => {
  for (const cancel of [true, false]) {
    const controller = new AbortController();
    const progress = [];
    let turns = 0;
    const worker = { async run() { turns++; return '["yes"]'; } };
    const result = repeat([rows], [worker], {
      config: {}, signal: controller.signal,
      progress(n) {
        progress.push(n);
        if (cancel) controller.abort();
      },
    });
    if (cancel) await assert.rejects(result, /abort/i);
    else await result;
    assert.equal(turns, cancel ? 1 : 2);
    assert.deepEqual(progress, cancel ? [1] : [1, 2]);
  }
});
