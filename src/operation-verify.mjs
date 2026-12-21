import { define, fields, object, texts, question, choices } from "./operation.mjs";
import { validate } from "./tools.mjs";
import { structured } from "./structured.mjs";

const offset = { type: ["integer", "null"] };
export const definition = define("batch_verify",
  "Classify texts with exact supporting quotes. Missing or invented evidence yields an abstention. Offsets use UTF-16, end exclusive.",
  object({ items: texts(100), question, choices }, ["items","question"]),
  "verdicts", object({ label: { type:["string","null"] }, evidence: { type:["string","null"] },
    start: offset, end: offset }));

export function prepare(args) {
  fields(args, ["items","question","choices"]);
  const task = validate({ question: args.question, choices: args.choices, text:"" });
  if (JSON.stringify(task).length > 8000) throw Error("Question and labels too long");
  const plan = structured(args.items, { label:"string", evidence:"string|null" },
    "Classify each source using the supplied question and allowed labels. Copy a short contiguous supporting quote verbatim into evidence. Return null evidence if unsupported.",
    { question:task.question, choices:task.choices });
  return { ...plan, key:"verdicts", finish: rows => rows.map(({ label, evidence }, i) => {
    const start = evidence?.trim() ? args.items[i].indexOf(evidence) : -1;
    if (start < 0 || !task.choices.includes(label))
      return { label:null, evidence:null, start:null, end:null };
    return { label, evidence, start, end:start + evidence.length };
  }) };
}
