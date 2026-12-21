import { fields, define, object, question, choices, text } from "./operation.mjs";
import { validate } from "./tools.mjs";
import { structured } from "./structured.mjs";
import { passes } from "./passes.mjs";

const examples = { type:"array",minItems:2,maxItems:500,
  items:object({text,expected:{type:"string"}}) };
const metric = object({accuracy:{type:"number"}, tokens:{type:["integer","null"]}, elapsed_ms:{type:"integer"}});
export const definition = define("batch_optimize",
  "Generate two alternative questions and compare with the original. Supply disjoint training, validation and held-out test examples. Only the winner sees the test split.",
  object({question,choices,train:examples,validation:examples,test:examples}),
  "trials", object({question, validation:metric, selected:{type:"boolean"}, test:{anyOf:[metric,{type:"null"}]}}));

export function prepare(args) {
  fields(args,["question","choices","train","validation","test"]);
  const task = validate({ question:args.question, choices:args.choices, text:"" });
  if (!args.choices || JSON.stringify(task).length > 8192) throw Error("Supply a compact question and explicit choices");
  const seen = new Set();
  for (const split of [args.train,args.validation,args.test]) {
    if (!Array.isArray(split) || split.length < 2 || split.length > 500)
      throw Error("Provide 2 to 500 examples per split");
    for (const row of split) {
      fields(row,["text","expected"]);
      validate({question:"?",text:row.text});
      const key = row.text.trim().normalize().toLowerCase();
      if (!key || seen.has(key) || !task.choices.includes(row.expected))
        throw Error("Expected unique examples with valid labels");
      seen.add(key);
    }
  }
  const sample = args.train.slice(0,12).map(({text,expected}) =>
    ({text:text.slice(0,180).toWellFormed(),expected}));
  const seed = structured([JSON.stringify(sample)],{precise:"string",contrastive:"string"},
    "Write two alternative standalone classification questions from the task and labeled examples. Clarify the decision boundary, keep the labels unchanged, avoid copying examples, and stay under 512 characters.",task);
  return { ...seed, key:"trials", finish:trials => trials,
    execute: (_,pool,opts) => optimize(seed,args,passes(pool,opts)) };
}

export async function optimize(seed,args,run) {
  const [proposals] = (await run(seed.items,seed.split)).labels;
  const prompts = [...new Set([args.question,...Object.values(proposals).map(s => s.trim()).filter(Boolean)])];
  async function measure(question, split) {
    const { labels, tokens, elapsed_ms } = await run(split.map(({text}) =>
      ({question,text,choices:args.choices})));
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
