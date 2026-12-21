import { define, fields, object, texts, checkTexts, question } from "./operation.mjs";
import { validate } from "./tools.mjs";

export const definition = define("semantic_search",
  "Score supplied passages for query relevance. Return zero-based indices and relevance scores from 1 to 10. Zero scores are excluded.",
  object({query:question, items:texts(10000), top_k:{type:"integer",minimum:1,maximum:500}},
    ["query","items"]), "matches",
  object({index:{type:"integer",minimum:0}, score:{type:"integer",minimum:1,maximum:10}}));

export function prepare(args) {
  fields(args,["items","query","top_k"]);
  checkTexts(args.items,10000);
  const { query, top_k=10 }=args;
  validate({question:query,text:""});
  if (!Number.isInteger(top_k) || top_k<1 || top_k>500) throw Error("Expected top_k between 1 and 500");
  const choices = Array.from({length:11},(_,i)=>String(10-i));
  const prompt="Rate relevance from 0 (irrelevant) to 10 (exact match) for this search query: "+query;
  return {
    key:"matches",
    replyBound: {
      count: Math.min(args.items.length, top_k),
      largest: { index: args.items.length - 1, score: 10 },
    },
    items:args.items.map(text=>({text,question:prompt,choices})),
    finish:labels=>labels.map((label,index)=>({index,score:Number(label)}))
      .filter(match=>match.score>0).sort((a,b)=>b.score-a.score || a.index-b.index).slice(0,top_k),
  };
}
