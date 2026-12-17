import { cwd, handshake, isolated, hello } from "./helpers.mjs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { batchFormat } from "../src/batch-format.mjs";
import { bulk, schedule } from "../src/work-queue.mjs";
import { adaptiveBulk, planBatch } from "../src/work-queue.mjs";
import { workers } from "../src/engine.mjs";
test("MCP handshake, tools and invalid inputs", async (t) => {
  const calls = [
    ["initialize", { protocolVersion: "2025-06-18" }],
    ["tools/list", {}],
    [
      "tools/call",
      { name: "judge", arguments: { question: "?", text: "", model: "other" } },
    ],
    [
      "tools/call",
      {
        name: "judge",
        arguments: { question: "?", text: "", choices: ["a", "a"] },
      },
    ],
    ["tools/call", { name: "batch_judge", arguments: { items: [] } }],
    [
      "tools/call",
      {
        name: "batch_judge",
        arguments: {
          items: [...Array(1001).fill({ text: "", question: "?" }), {}],
        },
      },
    ],
    ["ping", {}],
  ];
  const input =
    calls
      .map(([method, params], id) =>
        JSON.stringify({ jsonrpc: "2.0", method, params, id }),
      )
      .join("\n") + "\n";
  const replies = execFileSync(
    process.execPath,
    [
      "--import",
      new URL("./mock-workers.mjs", import.meta.url).href,
      fileURLToPath(new URL("../src/lev.mjs", import.meta.url)),
    ],
    {
      input: handshake + input.slice(input.indexOf("\n") + 1),
      env: isolated(t),
      encoding: "utf8",
      timeout: 5000,
    },
  )
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .sort((a, b) => a.id - b.id)
    .map((r) => r.result);
  assert.ok(replies[1].tools[0].inputSchema.properties.choices.maxItems >= 77);
  assert.equal(replies[0].protocolVersion, "2025-06-18");
  assert.deepEqual(
    replies[1].tools.map((t) => t.name),
    ["judge", "batch_judge"],
  );
  for (const reply of replies.slice(2, 6)) assert.equal(reply.isError, true);
  assert.equal(replies[1].tools[1].inputSchema.properties.items.minItems, 1);
  assert.deepEqual(replies[6], {});
});
test("Output schema and validation", async () => {
  const questions = [
    { question: "A?", text: "sample", choices: ["yes", "no"] },
    { question: "B?", text: "sample", choices: ["joy", "fear"] },
    { question: "C?", text: "sample", choices: ["yes", "no"] },
  ];
  const format = batchFormat(questions);
  assert.equal(Object.keys(format.schema.$defs).length, 2);
  assert.deepEqual(format.schema.required, ["q0", "q1", "q2"]);
  assert.equal(format.schema.additionalProperties, false);
  assert.equal(format.schema.properties.q1.$ref, "#/$defs/set1");
  assert.deepEqual(
    JSON.parse(format.decode('{"q2":"no","q1":"joy","q0":"yes"}')),
    ["yes", "joy", "no"],
  );
  for (const bad of [
    '{"q0":"yes","q1":"fear"}',
    '{"q0":"yes","q1":"fear","q3":"yes"}',
    '{"q0":"yes","q1":"disgust","q2":"yes"}',
    '{"q0":"joy","q1":"yes","q2":"no"}',
    '{"q0":"yes","q1":"fear","q2":"yes","q3":"no"}',
    '["yes","joy","no"]',
    "null",
    "broken",
  ])
    assert.throws(() => format.decode(bad));
  assert.equal(
    batchFormat(Array(100).fill(questions[0])).schema.required.length,
    100,
  );
});
test("Queue ordering, limits and error recovery", async () => {
  const slow = Promise.withResolvers();
  const trace = [];
  const ordered = await schedule([0, 1, 2, 3, 4], async (job, slot) => {
    trace.push([job, slot]);
    if (job === 0) await slow.promise;
    if (job === 4) slow.resolve();
    return job;
  });
  assert.deepEqual(ordered, [0, 1, 2, 3, 4]);
  assert.equal(trace[4][1], 1);
  let activeCount = 0,
    peak = 0;
  const fake = Array.from({ length: 4 }, () => ({
    async run(group) {
      assert.ok(group.length <= 25);
      peak = Math.max(peak, ++activeCount);
      await new Promise((resolve) =>
        setTimeout(resolve, group[0].text === "0" ? 10 : 1),
      );
      activeCount--;
      return JSON.stringify(group.map((i) => i.text));
    },
  }));
  for (const n of [101, 1000]) {
    const items = Array.from({ length: n }, (_, i) => ({
      text: String(i),
      choices: [String(i), "other"],
    }));
    assert.deepEqual(
      await bulk(items, fake),
      items.map((i) => i.text),
    );
  }
  assert.equal(peak, 4);
  const largeItems = Array.from({ length: 1001 }, (_, i) => ({
    text: String(i),
    choices: [String(i), "other"],
  }));
  const sizes = [];
  const worker = {
    async run(group) {
      sizes.push(group.length);
      return JSON.stringify(group.map((i) => i.text));
    },
  };
  assert.deepEqual(
    await bulk(largeItems, [worker], { batchSize: 500 }),
    largeItems.map((i) => i.text),
  );
  assert.deepEqual(sizes, [500, 500, 1]);
  for (const batchSize of [0, 1.5, 501])
    await assert.rejects(
      bulk(largeItems, [worker], { batchSize }),
      /Invalid batch size/,
    );
  let drained = 0;
  await assert.rejects(
    schedule([0, 1, 2, 3, 4], async (i) => {
      if (!i) throw Error("failure");
      await new Promise((resolve) => setTimeout(resolve, 3));
      drained++;
    }),
    /failure/,
  );
  assert.equal(drained, 3);
});
test("Adaptive sizing for 1 to 10,000 items", async () => {
  assert.equal(workers.length, 10);
  for (const invalid of [0, -1, 1.5, NaN, Infinity])
    assert.throws(() => planBatch(invalid), /Invalid item count/);

  for (const [n, count, batchSize] of [
    [1, 1, 1],
    [25, 1, 25],
    [26, 2, 13],
    [50, 2, 25],
    [100, 4, 25],
    [101, 5, 21],
    [250, 10, 25],
    [251, 10, 26],
    [500, 10, 50],
    [1000, 10, 100],
    [3700, 10, 370],
    [5000, 10, 500],
    [5001, 10, 251],
    [10000, 10, 500],
  ]) {
    assert.deepEqual(planBatch(n), { count, batchSize });
    const items = Array.from({ length: n }, (_, i) => ({
      text: String(i),
      choices: [String(i), "other"],
    }));
    const busy = new Set(),
      lengths = [];
    let maxActive = 0;
    const pool = workers.map((_, slot) => ({
      async run(group) {
        assert.ok(!busy.has(slot) && slot < count);
        busy.add(slot);
        lengths.push(group.length);
        maxActive = Math.max(maxActive, busy.size);
        await new Promise((resolve) => setTimeout(resolve, slot === 0 ? 6 : 1));
        busy.delete(slot);
        return JSON.stringify(group.map((item) => item.text));
      },
    }));
    assert.deepEqual(
      await adaptiveBulk(items, pool),
      items.map((item) => item.text),
    );
    assert.equal(maxActive, count);
    assert.equal(lengths.length, Math.ceil(n / batchSize));
    assert.ok(Math.max(...lengths) - Math.min(...lengths) <= 1);
  }
});

test("Valid tool calls preserve label order across batches without Codex", (t) => {
  const items = Array.from({ length: 101 }, (_, i) => ({
    text: "example",
    question: "Which label?",
    choices: [String(i), "other"],
  }));
  const input =
    [
      { method: "initialize", params: { protocolVersion: "2025-06-18" } },
      {
        method: "tools/call",
        params: {
          name: "judge",
          arguments: { text: "sample", question: "Any text?" },
        },
      },
      {
        method: "tools/call",
        params: { name: "batch_judge", arguments: { items } },
      },
    ]
      .map((request, id) => JSON.stringify({ jsonrpc: "2.0", id, ...request }))
      .join("\n") + "\n";
  const replies = execFileSync(
    process.execPath,
    [
      "--import",
      new URL("./mock-workers.mjs", import.meta.url).href,
      fileURLToPath(new URL("../luna.mjs", import.meta.url)),
    ],
    {
      input: handshake + input.slice(input.indexOf("\n") + 1),
      env: isolated(t),
      encoding: "utf8",
      timeout: 10000,
    },
  )
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .sort((a, b) => a.id - b.id)
    .map((r) => r.result);
  assert.equal(replies[0].serverInfo.name, "lev");
  assert.equal(replies[1].content[0].text, "yes");
  assert.deepEqual(
    JSON.parse(replies[2].content[0].text),
    items.map((i) => i.choices[0]),
  );
});
