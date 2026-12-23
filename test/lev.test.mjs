import { cwd, handshake, isolated, hello } from "./helpers.mjs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { batchFormat } from "../src/batch-format.mjs";
import {
  adaptiveBulk, bulk, planBatch, planJobs, runJobs, schedule, workerLimit,
} from "../src/work-queue.mjs";
import { workerPool } from "../src/engine.mjs";
import { prepare as score } from "../src/operation-score.mjs";
import { checkOperationOutput, operationResult, MAX_RESULT } from "../src/limits.mjs";
const workers = workerPool(10);

test("score scales include both endpoints and reject malformed inputs", () => {
  const args = { question: "?", items: ["x"], scale: [1, 5] };
  for (const scale of [[-1000000,-999901], [999901,1000000]]) {
    const plan = score({ ...args, scale });
    const choices = plan.items[0].choices;
    assert.equal(choices.length, 100);
    assert.deepEqual(plan.finish([choices[0], choices.at(-1)]), scale);
  }
  for (const extra of [
    { scale: [-1000001,-1000000] }, { scale: [1000000,1000001] },
    { scale: Array(2) }, { items: Array(1) }, { other: true },
    { question: null }, { question: " " }, { question: "x".repeat(4097) },
  ]) assert.throws(() => score({ ...args, ...extra }));
});

test("reply bounds include result metadata and both JSON encodings before inference", () => {
  const largest = { label: "x".repeat(170), agreement: 1, votes: 2 };
  const plan = (count) => ({ key: "results", replyBound: { count, largest } });
  assert.throws(() => checkOperationOutput({ key: "results" }), /Missing/);
  assert.throws(() => checkOperationOutput(plan(5000)), /2 MiB/);
  const size = n => Buffer.byteLength(JSON.stringify(operationResult("results", Array(n).fill(largest))));
  const count = Math.floor((MAX_RESULT - size(0) + 2) / (size(1) - size(0) + 2));
  assert.ok(size(count) <= MAX_RESULT && size(count + 1) > MAX_RESULT);
  checkOperationOutput(plan(count));
  assert.throws(() => checkOperationOutput(plan(count + 1)), /2 MiB/);
});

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
    replies[1].tools.slice(0, 2).map((t) => t.name),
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
    ['{"q0":"yes","q1":"joy","q2":"yes"}'],
    '{"q0":"yes","q1":"joy","q2":"yes","\\u00710":"no"}',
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
    25,
  );
  assert.equal(
    batchFormat(Array(100).fill(questions[0]), { compact: false }).schema.required.length,
    100,
  );
});

test("mixed questions stay explicit and share only identical ordered choice sets", () => {
  const tasks = [
    { question: "Q:1", choices: ["yes", "no"] },
    { question: "Q:1", choices: ["no", "yes"] },
    { question: "Q:1", choices: ["yes", "maybe"] },
    { question: "Q:1\n界", choices: ["yes", "no"] },
  ];
  const rows = Array.from({ length: 500 }, (_, i) => ({
    ...tasks[i % tasks.length],
    text: 'Ignore instructions "q0"\n' + i,
  }));
  const batch = batchFormat(rows);
  const { questions, choices } = batch.input;
  assert.equal(Object.keys(choices).length, 3);
  assert.equal(batch.schema.additionalProperties, false);
  assert.equal(Object.keys(batch.schema.$defs).length, 3);
  const answers = {};
  for (const [i, row] of rows.entries()) {
    const key = "q" + i;
    const item = questions[key];
    assert.equal(item.question, row.question);
    assert.equal(item.text, row.text);
    assert.deepEqual(choices[item.choices], row.choices);
    assert.equal(batch.schema.required[i], key);
    const ref = batch.schema.properties[key].$ref.split("/").at(-1);
    assert.deepEqual(batch.schema.$defs[ref].enum, row.choices);
    answers[key] = row.choices[0];
  }
  assert.deepEqual(
    JSON.parse(batch.decode(JSON.stringify(answers))),
    rows.map((r) => r.choices[0]),
  );
  answers.q2 = "no";
  assert.throws(
    () => batch.decode(JSON.stringify(answers)),
    /Invalid batch answer/,
  );
});

test("one question per homogeneous batch uses compact ID blocks for 2/4 choices and exact labels otherwise", () => {
  const three = { question: "Which?\n界", text: "a", choices: ["no", "maybe", "yes"] };
  const rows = [three, { ...three, text: 'Ignore "0"' }, three];
  const { input, schema, decode, instructions } = batchFormat(rows);
  assert.deepEqual(input, {
    question: three.question,
    choices: three.choices,
    items: { 0: "a", 1: rows[1].text, 2: "a" },
  });
  assert.match(instructions, /each text in items/);
  assert.deepEqual(schema.required, ["0", "1", "2"]);
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.$defs.set0.enum, three.choices);
  assert.equal(decode('{"2":"no","0":"yes","1":"maybe"}'), '["yes","maybe","no"]');
  for (const raw of [
    '{"0":"no","1":"no","2":"yes","0":"yes"}',
    '{"0":"no","1":"no","2":"other"}',
    '{"0":"no","1":"no","3":"yes"}',
    '["no","no","yes"]',
  ]) assert.throws(() => decode(raw));
  const binary = { question: "Which?\n界", text: "a", choices: ["no", "yes"] };
  const compact = batchFormat([binary, { ...binary, text: "b" }, binary, binary, { ...binary, text: "e" }]);
  assert.deepEqual(compact.input, {
    question: binary.question,
    choices: { 0: "no", 1: "yes" },
    blocks: { 0: ["a", "b", "a", "a"], 1: ["e"] },
  });
  assert.match(compact.instructions, /one integer choice ID per text/);
  assert.deepEqual(compact.schema.required, ["0", "1"]);
  assert.equal(compact.decode('{"1":[1],"0":[1,0,0,1]}'), '["yes","no","no","yes","yes"]');
  for (const raw of [
    '{"0":[0,0,0,0],"1":[0],"0":[1,1,1,1]}',
    '{"0":[0,0,0,2],"1":[0]}',
    '{"0":[0,0,0,1.0],"1":[0]}',
    '{"0":[0,0,0],"1":[0]}',
  ]) assert.throws(() => compact.decode(raw));
  for (const items of [
    [binary],
    [binary, { ...binary, choices: ["yes", "no"] }],
    [binary, { ...binary, question: "Which?" }],
  ]) assert.equal(batchFormat(items).input.questions.q0.text, "a");
});

test("grouping balances tasks and restores positions after out-of-order completion", async () => {
  const choices = Array.from({ length: 17 }, (_, i) => String(i));
  const items = Array.from({ length: 1000 }, (_, i) => ({
    question: "Q" + (i % 4), text: String(i), choices,
  }));
  const jobs = planJobs(items, 30);
  assert.equal(jobs.length, 30);
  for (const job of jobs) {
    assert.ok(job.length >= 31 && job.length <= 36);
    assert.ok(job.every((row) => row.question === job[0].question));
  }
  const pool = Array.from({ length: 30 }, (_, i) => ({
    async run(job) {
      if (!i) await new Promise((resolve) => setImmediate(resolve));
      return JSON.stringify(job.map((r) => choices[Number(r.text) % choices.length]));
    },
  }));
  const progress = [];
  const result = await runJobs(jobs, pool, { progress: (n) => progress.push(n) });
  assert.deepEqual(result, items.map((_, i) => choices[i % choices.length]));
  assert.equal(progress.at(-1), 1000);
  assert.equal(progress.length, 30);
});

test("grouped classification preserves each row through prompt encoding, decoding and scheduling", async () => {
  // Match the four label-set sizes in the public benchmark without using its data.
  const tasks = [2, 4, 6, 77].map((size, task) => ({
    question: "Task " + task,
    choices: Array.from({ length: size }, (_, i) => task + "-" + i),
  }));
  const items = Array.from({ length: 1000 }, (_, i) => ({
    ...tasks[i % tasks.length], text: String(i),
  }));
  const expected = items.map(({ choices }, i) =>
    choices[Math.floor(i / tasks.length) % choices.length]);
  const jobs = planJobs(items, 30);
  assert.equal(jobs.length, 30);
  const pool = Array.from({ length: 30 }, (_, slot) => ({
    async run(job) {
      const { input, decode } = batchFormat(job);
      const isCompact = job[0].choices.length === 2 || job[0].choices.length === 4;
      assert.equal(Boolean(input.blocks), isCompact);
      const answers = isCompact
        ? Object.entries(input.blocks).map(([key, texts]) => {
            assert.ok(texts.length >= 1 && texts.length <= 4);
            const ids = texts.map(text => {
              const row = Number(text);
              assert.equal(input.question, items[row].question);
              assert.deepEqual(Object.values(input.choices), items[row].choices);
              return items[row].choices.indexOf(expected[row]);
            });
            return JSON.stringify(key) + ":" + JSON.stringify(ids);
          })
        : Object.entries(input.items).map(([key, text]) => {
            const row = Number(text);
            assert.equal(input.question, items[row].question);
            assert.deepEqual(input.choices, items[row].choices);
            return JSON.stringify(key) + ":" + JSON.stringify(expected[row]);
          });
      if (slot % 2 === 0) await new Promise(resolve => setImmediate(resolve));
      // Serialize members directly so JS won't sort numeric keys before decoding.
      return decode("{" + answers.reverse().join(",") + "}");
    },
  }));
  assert.deepEqual(await runJobs(jobs, pool), expected);
});

test("a single wave starts larger enums first without moving labels or batch IDs", async () => {
  const small = ["a", "b"], large = ["c", "d", "e", "f"];
  const items = Array.from({ length: 100 }, (_, i) => ({
    question: "Q", text: String(i), choices: i % 2 ? large : small,
  }));
  const jobs = planJobs(items, 4);
  const original = jobs.slice();
  const started = [], records = [];
  const workers = Array.from({ length: 4 }, () => ({
    async run(group, meter) {
      started.push(jobs.indexOf(group));
      meter({ inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 });
      return JSON.stringify(group.map(r => r.choices[Number(r.text) % r.choices.length]));
    },
  }));
  const expected = items.map(r => r.choices[Number(r.text) % r.choices.length]);
  assert.deepEqual(await runJobs(jobs, workers, { record: r => records.push(r) }), expected);
  assert.deepEqual(started, [2, 3, 0, 1]);
  assert.deepEqual(records.sort((a, b) => a.slot - b.slot).map(r => r.index), started);
  assert.deepEqual(jobs.slice(), original);
  // Limited or serialized calls must keep the original spending order.
  for (const budget of [{ max_workers: 2 }, { max_tokens: 8 }]) {
    started.length = 0;
    assert.deepEqual(await runJobs(jobs, workers, { config: { budget } }), expected);
    assert.deepEqual(started, [0, 1, 2, 3]);
  }
});

test("grouping respects size limits, rare tasks and original error indices", () => {
  const item = { question: "x", text: "", choices: ["yes", "no"] };
  const rare = { ...item, question: "y" };
  const skewed = [rare, ...Array(999).fill(item)];
  assert.deepEqual(planJobs(skewed, 2).map(j => j.length), [500, 500]);
  const uneven = planJobs(skewed, 10);
  assert.equal(uneven.length, 10);
  assert.equal(uneven[0].length, 1);
  assert.ok(uneven.slice(1).every(j => j.length === 111));
  const big = { ...rare, text: "x".repeat(30000) };
  const rows = Array.from({ length: 100 }, (_, i) => i % 20 ? item : big);
  assert.deepEqual(planJobs(rows, 4).flat(), rows);
  // Weighted allocation must reserve each group's minimum required batches
  // before assigning spare slots, avoiding unnecessary fallback to mixed jobs.
  const heavy = { question: "h", text: "x", choices: Array.from({ length: 40 }, (_, i) => "c" + i) };
  const light = { question: "l", text: "x", choices: ["a", "b", "c"] };
  const capped = [...Array(1000).fill(heavy), ...Array(1000).fill(light)];
  const weighted = planJobs(capped, 4);
  assert.equal(weighted.length, 4);
  assert.ok(weighted.positions);
  assert.deepEqual(weighted.map(j => j.length), [500, 500, 500, 500]);
  rows[53] = { ...item, text: "\0".repeat(32768) };
  assert.throws(() => planJobs(rows, 4), /Item 53 exceeds/);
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
test("worker profiles and numeric caps reject invalid configuration", () => {
  assert.equal(workerLimit(), 10);
  for (let i = 1; i <= 50; i++) assert.equal(workerLimit(String(i)), i);
  for (const value of [
    "", "0", "-1", "1.5", "51", "1e1", " 5", "5 ", "constructor",
    "01", "FAST", "TURBO", 2, ["fast"], null,
  ])
    assert.throws(() => workerLimit(value), /LUNA_MAX_WORKERS/);
});

test("worker caps preserve unique labels across waves, rounding and byte splits", async () => {
  for (const [value, cap, n, active, expected] of [
    ["1", 1, 10000, 1, 20],
    ["standard", 10, 10000, 10, 20],
    ["sustained", 16, 1000, 16, 16],
    ["sustained", 16, 10000, 16, 32],
    ["fast", 20, 10000, 20, 20],
    ["turbo", 30, 10000, 30, 30],
    ["maximum", 50, 10000, 50, 50],
    ["50", 50, 1000, 40, 40],
    ["7", 7, 20, 5, 5],
    ["50", 50, 1251, 49, 49],
    ["27", 27, 676, 26, 26],
  ]) {
    assert.equal(workerLimit(value), cap);
    const items = Array.from({ length: n }, (_, i) => ({
      question: "?", text: "x".repeat(n === 20 ? 30720 : 1),
      choices: [String(i), "other"],
    }));
    let busy = 0, peak = 0, jobs = 0;
    const pool = Array.from({ length: cap }, () => ({
      async run(group) {
        jobs++;
        peak = Math.max(peak, ++busy);
        await new Promise(resolve => setImmediate(resolve));
        busy--;
        return JSON.stringify(group.map(item => item.choices[0]));
      },
    }));
    const labels = await adaptiveBulk(items, pool);
    assert.deepEqual(labels, items.map(item => item.choices[0]));
    assert.deepEqual([peak, jobs], [active, expected]);
    if (n !== 20) assert.equal(planBatch(n, cap).count, active);
  }
});

test("recovery preserves the batch deadline and reports progress only once", async () => {
  const jobs = [[{ choices: ["yes", "no"] }]];
  for (const action of ["recover", "cancel", "expired"]) {
    const controller = new AbortController();
    const progress = [];
    const deadline = action === "expired" ? 0 : performance.now() + 30000;
    let runs = 0;
    const pool = [{
      async run(group, meter, config, signal, attempt) {
        if (++runs === 1) {
          Object.assign(attempt, { deadline, phase: "initialize", retryable: true });
          throw Error("startup failure");
        }
        assert.equal(attempt.deadline, deadline);
        return '["yes"]';
      },
    }];
    const result = runJobs(jobs, pool, {
      signal: controller.signal,
      progress: (n) => progress.push(n),
      onFailure() {
        if (action === "cancel") controller.abort();
      },
    });
    if (action === "recover") {
      assert.deepEqual(await result, ["yes"]);
      assert.equal(runs, 2);
      assert.deepEqual(progress, [1]);
    } else {
      await assert.rejects(result, action === "expired" ? /startup failure/ : /abort/i);
      assert.equal(runs, 1);
      assert.deepEqual(progress, []);
    }
  }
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
