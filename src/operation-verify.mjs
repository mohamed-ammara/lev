import { define, fields, object, texts, question, choices } from "./operation.mjs";
import { validate } from "./tools.mjs";
import { structured } from "./structured.mjs";
import { largestField } from "./operation-extract.mjs";
import { largestReplyValue } from "./limits.mjs";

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
    "Classify each source using the supplied question and allowed labels. Copy a short contiguous supporting quote verbatim into evidence (at most 512 UTF-16 units). Return null evidence if unsupported.",
    { question:task.question, choices:task.choices });
  // Each source has at most 32,768 code points, or 65,536 UTF-16 units.
  const largest = {
    label: largestReplyValue([...task.choices, null]),
    evidence: largestField, start: 65536, end: 65536,
  };
  return {
    ...plan, key: "verdicts", replyBound: { count: args.items.length, largest },
    finish: rows => rows.map(({ label, evidence }, i) => {
      const start = evidence?.trim() ? args.items[i].indexOf(evidence) : -1;
      if (start < 0 || !task.choices.includes(label))
        return { label:null, evidence:null, start:null, end:null };
      return { label, evidence, start, end:start + evidence.length };
    }),
  };
}
