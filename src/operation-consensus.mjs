import { define, fields, object, question, choices, texts, checkTexts } from "./operation.mjs";
import { validate } from "./tools.mjs";
import { freshJobs } from "./fresh-workers.mjs";
import { largestReplyValue } from "./limits.mjs";

const count = { type: "integer", minimum: 2, maximum: 9 };
export const definition = define("batch_consensus",
  "Repeat judgments in separate model turns. Return the most frequent label, null on a tie, and its observed vote share.",
  object({ items: texts(5000), question, choices, votes: count }, ["items", "question"]),
  "results", object({ label: { type: ["string", "null"] }, votes: count,
    agreement: { type: "number", minimum: 0, maximum: 1 } }));

function summarize(labels) {
  const counts = new Map();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  const [label, top] = sorted[0];
  return { label: sorted[1]?.[1] === top ? null : label,
    agreement: top / labels.length, votes: labels.length };
}

export function prepare(args) {
  fields(args, ["question", "choices", "items", "votes"]);
  checkTexts(args.items, 5000);
  const { items, votes = 3, question, choices } = args;
  if (!Number.isInteger(votes) || votes < 2 || votes > 9 || items.length * votes > 10000)
    throw Error("Expected 2 to 9 votes and at most 10000 judgments");
  const task = validate({ question, choices, text: "" });
  return {
    key: "results",
    replyBound: {
      count: items.length,
      largest: {
        label: largestReplyValue([...task.choices, null]),
        agreement: largestReplyValue(Array.from({ length: votes }, (_, i) => (i + 1) / votes)),
        votes,
      },
    },
    items: items.map(text => ({ ...task, text })),
    execute(jobs, pool, options) {
      // The same question and choices preserve input order in every wave.
      const repeated = Array.from({ length: votes }, () => jobs).flat();
      return freshJobs(repeated, pool, options);
    },
    finish: labels => items.map((_, i) =>
      summarize(Array.from({ length: votes }, (_, v) => labels[v * items.length + i]))),
  };
}
