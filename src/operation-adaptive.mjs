import { fields, define, object, texts, question, choices, checkTexts } from "./operation.mjs";
import { validate } from "./tools.mjs";
import { passes } from "./passes.mjs";
import { largestReplyValue } from "./limits.mjs";

export const definition = define("batch_adaptive",
  "Classify once, then run two independent reviews only for ambiguous items. Review disagreement produces null.",
  object({question, choices: { ...choices, maxItems: 99 }, items:texts(3000)}, ["question","items"]), "results",
  object({label:{type:["string","null"]}, escalated:{type:"boolean"}, judgments:{type:"integer"}}));

export function prepare(args) {
  fields(args, ["items","question","choices"]);
  checkTexts(args.items,3000);
  const { question, choices } = validate({ question:args.question, choices:args.choices, text:"" });
  const unsure = "__review__";
  if (choices.includes(unsure) || choices.length > 99) throw Error("Reserve one choice for __review__");
  const first = [...choices, unsure];
  // The first pass has both the longest prefix and the extra review choice.
  const prompt = "If ambiguous or uncertain, choose __review__. Otherwise answer: " + question;
  const rows = args.items.map(text => ({ text, choices: first, question: prompt }));
  return {
    items:rows, key:"results", finish:results => results,
    replyBound: {
      count: rows.length,
      largest: { label: largestReplyValue([...choices, null]), escalated: false, judgments: 1 },
    },
    execute: passes(run => resolve(rows, question, choices, run)),
  };
}

export async function resolve(rows, question, choices, run) {
  const {labels} = await run(rows);
  const pending = rows.filter((_, i) => labels[i] === "__review__");
  const reviews = [];
  if (pending.length) {
    for (const prefix of ["Consider the strongest evidence. ", "Check for counterexamples. "]) {
      const items = pending.map(({text}) => ({ text, choices, question:prefix + question }));
      reviews.push((await run(items)).labels);
    }
  }
  let index = 0;
  return labels.map(label => {
    if (label !== "__review__") return {label, escalated:false, judgments:1};
    const i = index++;
    return {label:reviews[0][i] === reviews[1][i] ? reviews[0][i] : null, escalated:true, judgments:3};
  });
}
