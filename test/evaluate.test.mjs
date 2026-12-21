import test from "node:test";
import assert from "node:assert/strict";
import { invoke } from "./operation-helper.mjs";

import { prepare } from "../src/operation-evaluate.mjs";

const a = { key: "fresh", question: "Original?" };
const b = { key: "tone", question: "Tone?", choices: ["dark", "light"] };
const args = { items: ["first", "second"], criteria: [a, b] };
test("criteria return one object per input with each criterion's own choices", t => {
  assert.deepEqual(invoke(t, "batch_evaluate", args).structuredContent.evaluations,
    Array(2).fill({ fresh: "yes", tone: "dark" }));
  assert.deepEqual(prepare(args).finish(["no", "light", "yes", "dark"]),
    [{ fresh: "no", tone: "light" }, { fresh: "yes", tone: "dark" }]);
  for (const criteria of [[a, a], [a], [a, { ...b, key: "__proto__" }]])
    assert.throws(() => prepare({ ...args, criteria }));
  assert.throws(() => prepare({ items: Array(4000).fill("a"), criteria: [a, b, b] }));
});
