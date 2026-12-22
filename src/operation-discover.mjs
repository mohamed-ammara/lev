import { define, object, texts, fields, checkTexts, question } from "./operation.mjs";
import { structured } from "./structured.mjs";
import { passes } from "./passes.mjs";
import { validate } from "./tools.mjs";
import { splitJobs } from "./work-queue.mjs";

const assignment = question => "Pick the best matching theme or Other. " + question;

export const definition = define("batch_discover",
  "Infer themes from a spread of texts, then assign each text to a theme. Results contain each theme and original indices.",
  object({items:texts(10000),question,max_categories:{type:"integer", minimum:2,maximum:12}},["items"]),
  "categories",object({theme:{type:"string"}, indices:{type:"array",items:{type:"integer"}}}));

export function prepare(args) {
  fields(args,["items","question","max_categories"]);
  checkTexts(args.items,10000);
  const {items,question = "What recurring topics are present?",max_categories:k = 6} = args;
  validate({question,text:""});
  if (!Number.isInteger(k) || k < 2 || k > 12) throw Error("Expected 2 to 12 categories");
  // Even the shortest feasible theme must fit alongside the fallback.
  const prompt = assignment(question);
  splitJobs(items.map(text => ({ text, question: prompt, choices: ["x", "Other"] })), 500);
  const count = Math.min(32,items.length);
  const samples = Array.from({length:count},(_,i) =>
    items[Math.round(i*(items.length-1)/Math.max(1,count-1))].slice(0,150).toWellFormed());
  const schema = Object.fromEntries(Array.from({length:k},(_,i) => ["topic"+i,"string|null"]));
  const seed = structured([JSON.stringify(samples)],schema,
    "Infer distinct recurring themes from the sample for the supplied question. Consolidate synonyms. Use concise labels of at most 80 characters. Return null for surplus slots.",{question});
  // Every index occurs exactly once. Putting them in one group maximizes
  // separators, even when all k themes plus Other appear in the result.
  const entries = Array.from({ length: k + 1 }, () => ({ theme: "\u0001".repeat(80), indices: [] }));
  entries[0].indices = Array.from(items.keys());
  return {
    ...seed,key:"categories", finish:groups => groups,
    replyBound: { entries },
    execute: passes(run => discover(seed, items, question, run)),
  };
}

export async function discover(seed, items, question, run) {
  const [topics] = (await run(seed.items)).labels;
  const names = new Map();
  for (const value of Object.values(topics)) {
    const label = value?.trim().replace(/\s+/g," ");
    if (label && label.length <= 80) names.set(label.toLowerCase(), label);
  }
  names.set("other","Other");
  if (names.size < 2) throw Error("Invalid batch answer");
  const choices = [...names.values()];
  const prompt = assignment(question);
  const rows = items.map(text => ({ text, choices, question: prompt }));
  const {labels} = await run(rows);
  const groups = new Map(choices.map(theme => [theme,[]]));
  labels.forEach((label,i) => groups.get(label).push(i));
  return Array.from(groups, ([theme,indices]) => ({theme,indices})).filter(g => g.indices.length);
}
