import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { settingsPath } from "./config.mjs";
import { validate } from "./tools.mjs";
import { splitJobs } from "./work-queue.mjs";
import { judgeFile } from "./file-judge.mjs";

export const help = "template create NAME FILE.json | list | show NAME[@VERSION] | run NAME[@VERSION] INPUT OUTPUT";
const root = join(dirname(settingsPath), "templates");
function parse(ref) {
  const match = /^([a-z][a-z0-9_-]{0,47})(?:@([1-9][0-9]{0,5}))?$/.exec(ref || "");
  if (!match) throw Error("Use a lowercase template name and optional @version");
  return { name: match[1], version: Number(match[2] || 0) };
}
async function readTemplate(file) {
  const raw = await readFile(file);
  let data;
  try { data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)); }
  catch { throw Error("Invalid template JSON or UTF-8"); }
  if (typeof data?.column !== "string" || !data.column.trim() || !data.column.isWellFormed() ||
      Object.keys(data).some(k => !["question", "column", "choices"].includes(k)))
    throw Error("Expected column, question and optional choices");
  const { question, choices } = validate({ question: data.question, choices: data.choices, text: "" });
  if (choices.some(c => c.includes(",") || c.trim() !== c))
    throw Error("Template choices cannot contain commas or outer spaces");
  // Even an empty text must fit the scheduler's encoded choice budget.
  splitJobs([{ question, choices, text: "" }], 1);
  return { column: data.column, question, choices };
}
async function list() {
  let files;
  try { files = await readdir(root); }
  catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  return files.filter(f => /^[a-z][a-z0-9_-]{0,47}@[1-9][0-9]{0,5}[.]json$/.test(f))
    .map(f => f.slice(0, -5)).sort();
}
async function latest(name) {
  return (await list()).reduce((v, ref) => {
    const p = parse(ref);
    return p.name === name ? Math.max(v, p.version) : v;
  }, 0);
}
export async function template(ref) {
  const { name, version } = parse(ref);
  const v = version || await latest(name);
  if (!v) throw Error("Unknown template");
  try { return await readTemplate(join(root, name + "@" + v + ".json")); }
  catch (error) {
    if (error.code === "ENOENT") throw Error("Unknown template");
    throw error;
  }
}
export async function run([action, ref, input, output, ...extra], ctx) {
  if (extra.length) throw Error(help);
  if (action === "list" && ref === undefined) return list();
  if (action === "show" && input === undefined) return template(ref);
  if (action === "create" && input && output === undefined) {
    const { name, version } = parse(ref);
    if (version) throw Error("Versions are assigned automatically");
    const data = await readTemplate(input);
    const id = name + "@" + (await latest(name) + 1);
    parse(id);
    await mkdir(root, { recursive: true, mode: 0o700 });
    await writeFile(join(root, id + ".json"), JSON.stringify(data), { flag: "wx", mode: 0o600 });
    return { id };
  }
  if (action !== "run" || !output) throw Error(help);
  const t = await template(ref);
  return judgeFile([input, "--column", t.column, "--question", t.question, "--choices",
    t.choices.join(","), "--output", output], ctx.config, ctx.limit);
}
