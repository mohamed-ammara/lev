import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { batchFormat } from "../src/batch-format.mjs";
import { choiceFormat, modes } from "../benchmarks/choice-ids.mjs";

const choices = ['0', 'a":雪', 'x\\', 'a:b'];
const items = Array.from({ length: 9 }, (_, i) => ({
  text: "text " + i, choices, question: "Which label?",
}));
const format = mode => choiceFormat(batchFormat(items, { compact: false }), mode);

for (const mode of modes) {
  test(mode + " restores label order and rejects bad counts", () => {
    const { input, schema, decode } = format(mode);
    const required = schema.required;
    const numeric = mode !== "labels4" && mode !== "legacy";
    const blocks = input.blocks;
    assert.deepEqual(Object.values(input.choices), choices);
    assert.deepEqual(Object.values(blocks ?? input.items).flat(), items.map(r => r.text));
    assert.equal(schema.additionalProperties, false);
    const expected = items.map((_, i) => choices[i % choices.length]);
    const answers = Object.entries(blocks ?? input.items).map(([key, texts]) => {
      const answer = text => {
        const i = items.findIndex(r => r.text === text);
        return numeric ? i % choices.length : expected[i];
      };
      return [key, blocks ? texts.map(answer) : answer(texts)];
    });
    const raw = "{" + answers.reverse().map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",") + "}";
    assert.deepEqual(JSON.parse(decode(raw)), expected);
    assert.throws(() => decode('{"0":null,' + raw.slice(1)));
    assert.throws(() => decode(raw.replace('"0":', '"99":')));
    for (const bad of [null, "null", "[]", "{}", "{", '{"0":0}'])
      assert.throws(() => decode(bad));
    if (blocks) {
      const last = required.at(-1);
      const spec = schema.properties[last];
      assert.equal(spec.minItems, 1);
      assert.equal(spec.maxItems, 1);
      for (const value of [0, [], [0, 1], [null], ["unknown"], [[0]]])
        assert.throws(() => decode(JSON.stringify({ ...JSON.parse(raw), [last]: value })));
    }
  });
}

test("choice IDs are bounded, unquoted integers even when JSON.parse rounds", () => {
  for (const mode of ["keyed", "ids4", "ids8", "adaptive4", "adaptive4w", "adaptive"]) {
    const { input, schema, decode } = format(mode);
    const id = input.blocks ? schema.properties[0].items : schema.$defs.set0;
    assert.deepEqual(id, { type: "integer", minimum: 0, maximum: choices.length - 1 });
    const raw = JSON.stringify(Object.fromEntries(schema.required.map(k =>
      [k, input.blocks ? input.blocks[k].map(() => 0) : 0])));
    for (const bad of ['"0"', '-1', '4', 'false', '1e0', '1.000000000000000001', '0.2'])
      assert.throws(() => decode(raw.replace(/(:\[?)0/, (_, prefix) => prefix + bad)));
  }
});

test("single, mixed and extraction batches retain the original formatter", () => {
  for (const group of [
    items.slice(0, 1),
    [items[0], { ...items[1], question: "Different?" }],
    [items[0], { ...items[1], choices: choices.toReversed() }],
    [{ text: "source", schema: { title: "string" }, task: "extract" }],
  ]) {
    const batch = batchFormat(group, { compact: false });
    for (const mode of modes) assert.equal(choiceFormat(batch, mode), batch);
  }
  assert.throws(() => format("unknown"));
});

test("adaptive uses eight-text ID blocks only for shared two- and four-choice tasks", () => {
  for (const count of [2, 3, 4, 5, 6, 77, 100]) {
    const labels = Array.from({ length: count }, (_, i) => "option " + i);
    const group = items.map(item => ({ ...item, choices: labels }));
    const original = batchFormat(group, { compact: false });
    const adaptive = choiceFormat(original, "adaptive");
    if (count === 2 || count === 4) {
      assert.deepEqual(adaptive.schema.required, ["0", "1"]);
      assert.deepEqual(Object.values(adaptive.input.choices), labels);
      assert.equal(adaptive.schema.properties[0].items.maximum, count - 1);
      const raw = '{"1":[0],"0":[1,0,0,1,0,1,1,0]}';
      assert.deepEqual(JSON.parse(adaptive.decode(raw)),
        [1, 0, 0, 1, 0, 1, 1, 0, 0].map(i => labels[i]));
    } else {
      assert.equal(adaptive, original);
    }
  }
});

test("prepared candidate uses the selected format and refuses to overwrite a tree", async t => {
  const temp = mkdtempSync(join(tmpdir(), "lev-choices-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const target = join(temp, "candidate");
  const prepare = mode => execFileSync(process.execPath,
    ["benchmarks/prepare-choice-ids.mjs", mode, target], { stdio: "pipe" });
  assert.throws(() => prepare("bad"));
  prepare("ids4");
  assert.throws(() => prepare("labels4"));
  const { batchFormat: candidate } = await import(pathToFileURL(join(target, "src/batch-format.mjs")));
  const labels = Array.from({ length: 77 }, (_, i) => "label " + i);
  const group = items.slice(0, 5).map(item => ({ ...item, choices: labels }));
  const batch = candidate(group);
  assert.deepEqual(batch.schema.required, ["0", "1"]);
  assert.equal(batch.schema.properties[0].items.maximum, 76);
  assert.deepEqual(JSON.parse(batch.decode('{"1":[76],"0":[75,2,0,11]}')),
    [75, 2, 0, 11, 76].map(i => labels[i]));
  assert.throws(() => batch.decode('{"0":[75,2,0,11],"1":[77]}'));
});

test("adaptive balances workers by choice count and returns interleaved answers in order", async t => {
  const temp = mkdtempSync(join(tmpdir(), "lev-adaptive-"));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const sets = [2, 4, 6, 77].map(n => Array.from({ length: n }, (_, i) => "label " + i));
  const rows = Array.from({ length: 1000 }, (_, i) => ({
    text: String(i), choices: sets[i % 4], question: "Which label?",
  }));
  const expected = rows.map(({ choices }, i) => choices[Math.floor(i / 4) % choices.length]);
  for (const mode of ["legacy", "adaptive4", "adaptive4w", "adaptive"]) {
    const target = join(temp, mode);
    execFileSync(process.execPath, ["benchmarks/prepare-choice-ids.mjs", mode, target]);
    const load = file => import(pathToFileURL(join(target, "src", file)));
    const { planJobs, adaptiveBulk } = await load("work-queue.mjs");
    const { batchFormat: format } = await load("batch-format.mjs");
    const jobs = planJobs(rows, 16);
    assert.equal(jobs.length, 16);
    assert.deepEqual(sets.map(set => jobs.filter(job => job[0].choices === set).length),
      mode === "adaptive" || mode === "adaptive4w" ? [4, 3, 3, 6] : [4, 4, 4, 4]);
    const workers = Array.from({ length: 16 }, () => ({
      async run(group) {
        const { input, decode } = format(group);
        const labels = group.map(({ text }) => expected[Number(text)]);
        if (!input.blocks) return decode(JSON.stringify(Object.fromEntries(labels.entries())));
        const width = mode === "adaptive" ? 8 : 4;
        assert.equal(input.blocks[0].length, width);
        const reply = Object.entries(input.blocks).map(([key, texts]) => [
          key, texts.map(text => group[0].choices.indexOf(expected[Number(text)])),
        ]);
        return decode(JSON.stringify(Object.fromEntries(reply.reverse())));
      },
    }));
    assert.deepEqual(await adaptiveBulk(rows, workers), expected);
  }
});
