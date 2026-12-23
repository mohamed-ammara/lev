import { fields, define, object, question, choices, text } from "./operation.mjs";
import { validate } from "./tools.mjs";
import { structured } from "./structured.mjs";
import { passes } from "./passes.mjs";
import { splitJobs } from "./work-queue.mjs";
import { largestField } from "./operation-extract.mjs";

const examples = { type:"array",minItems:2,maxItems:500,
  items:object({text,expected:{type:"string"}}) };
const metric = object({accuracy:{type:"number"}, tokens:{type:["integer","null"]}, elapsed_ms:{type:"integer"}});
export const definition = define("batch_optimize",
  "Generate two alternative questions and compare with the original. Supply disjoint training, validation and held-out test examples. Only the winner sees the test split.",
  object({question,choices,train:examples,validation:examples,test:examples}),
  "trials", object({question, validation:metric, selected:{type:"boolean"}, test:{anyOf:[metric,{type:"null"}]}}));

const examplesFor = (split, question, choices) => split.map(({ text }) => ({ question, text, choices }));

function checkSplit(args, name, question) {
  splitJobs(examplesFor(args[name], question, args.choices), 500, false, name);
}

function sampleTrain(train, limit = 12) {
  const buckets = new Map();
  for (const row of train) {
    if (!buckets.has(row.expected)) buckets.set(row.expected, []);
    buckets.get(row.expected).push(row);
  }
  const picked = [];
  const cursors = [...buckets.values()].map(rows => ({ rows, next: 0 }));
  while (picked.length < limit) {
    let added = false;
    for (const bucket of cursors) {
      if (picked.length >= limit) break;
      if (bucket.next < bucket.rows.length) {
        const { text, expected } = bucket.rows[bucket.next++];
        picked.push({ text: text.slice(0, 180).toWellFormed(), expected });
        added = true;
      }
    }
    if (!added) break;
  }
  return picked;
}

export function prepare(args) {
  fields(args,["question","choices","train","validation","test"]);
  const task = validate({ question:args.question, choices:args.choices, text:"" });
  if (!args.choices || JSON.stringify(task).length > 8192) throw Error("Supply a compact question and explicit choices");
  const seen = new Set();
  for (const name of ["train", "validation", "test"]) {
    const split = args[name];
    if (!Array.isArray(split) || split.length < 2 || split.length > 500)
      throw Error("Provide 2 to 500 examples per split");
    for (const [index, row] of split.entries()) {
      try {
        fields(row, ["text", "expected"]);
        validate({ question: "?", text: row.text });
      } catch (error) {
        throw Error(name + " " + index + ": " + error.message);
      }
      const key = row.text.trim().normalize().toLowerCase();
      if (!key || seen.has(key) || !task.choices.includes(row.expected))
        throw Error(name + " " + index + ": Expected unique examples with valid labels");
      seen.add(key);
    }
    checkSplit(args, name, task.question);
  }
  const sample = sampleTrain(args.train, 12);
  const seed = structured([JSON.stringify(sample)],{precise:"string",contrastive:"string"},
    "Write two alternative standalone classification questions from the task and labeled examples. Clarify the decision boundary, keep the labels unchanged, avoid copying examples, and stay under 512 characters.",task);
  // Nonnegative integer counters and ratios of counts up to 500 all fit
  // within the serialized width of Number.MAX_VALUE.
  const max = Number.MAX_VALUE;
  const limits = { accuracy: max, tokens: max, elapsed_ms: max };
  const entries = [task.question, largestField, largestField].map(question =>
    ({ question, validation: limits, selected: false, test: limits }));
  return { ...seed, key: "trials", finish: trials => trials, replyBound: { entries },
    execute: passes(run => optimize(seed, args, run)) };
}

export async function optimize(seed,args,run) {
  const [proposals] = (await run(seed.items)).labels;
  const prompts = [...new Set([args.question,...Object.values(proposals).map(s => s.trim()).filter(Boolean)])];
  // Validate all candidates locally before spending any evaluation turns.
  for (const prompt of prompts.slice(1)) {
    checkSplit(args, "validation", prompt);
    checkSplit(args, "test", prompt);
  }
  async function measure(question, split) {
    const { labels, tokens, elapsed_ms } = await run(examplesFor(split, question, args.choices));
    const hits = labels.filter((label,i) => label === split[i].expected).length;
    return {accuracy:hits / split.length,tokens,elapsed_ms};
  }
  const results = [];
  for (const question of prompts) results.push({ question, validation:await measure(question,args.validation),
    selected:false,test:null });
  const best = results.reduce((a,b) => b.validation.accuracy > a.validation.accuracy ? b : a);
  best.selected = true;
  best.test = await measure(best.question,args.test);
  return results;
}
