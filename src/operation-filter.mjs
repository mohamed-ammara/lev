import { define, fields, object, texts, checkTexts, question } from "./operation.mjs";
import { validate } from "./tools.mjs";

export const definition = define("batch_filter",
  "Keep texts matching a condition. Return only their zero-based indices in input order.",
  object({condition:question, items:texts(10000)}),
  "indices", {type:"integer", minimum:0});

export function prepare(args) {
  fields(args,["items","condition"]);
  checkTexts(args.items,10000);
  const task = validate({question:args.condition, text:""});
  return {
    key:"indices",
    replyBound: { count: args.items.length, largest: args.items.length - 1 },
    items:args.items.map(text=>({...task,text})),
    finish:labels=>labels.flatMap((label,i)=>label==="yes" ? [i] : []),
  };
}
