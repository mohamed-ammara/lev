import { lstat, readdir, readFile } from "node:fs/promises";
import { join, relative, basename, extname, resolve } from "node:path";
import { workerPool } from "./engine.mjs";
import { planJobs, runJobs } from "./work-queue.mjs";
import { validate } from "./tools.mjs";
import { publicError } from "./config.mjs";

export const help = "search PATH QUERY [--top N] [--candidates N] [--dry-run]\n" +
  "Use --dry-run to inspect paths and excerpts locally before sending them to Codex. " +
  "Hidden and credential-like names are skipped, including the root. Git ignores do not apply. " +
  "Queries without a three-character term use a literal match.";
const extensions = new Set(".js .ts .jsx .tsx .mjs .cjs .md .txt .py .java .cs .go .rs .rb .sql .php .html .css .cpp .c .h .swift .kt .vue".split(" "));
const skip = new Set(["node_modules","dist","build","coverage","vendor","target","__pycache__","venv"]);

async function* files(path) {
  const name = basename(path);
  if (name.startsWith(".") || skip.has(name.toLowerCase()) ||
      /secret|credential|private[_-]?key|password|tokens?(?:[.]|$)|[.]min[.]/i.test(name)) return;
  let st;
  try { st = await lstat(path); }
  catch (e) { if (["EACCES","EPERM","ENOENT"].includes(e.code)) return; throw e; }
  if (st.isSymbolicLink()) return;
  if (st.isDirectory()) {
    let entries;
    try { entries = await readdir(path); }
    catch (e) { if (["EACCES","EPERM","ENOENT"].includes(e.code)) return; throw e; }
    for (const child of entries.sort()) yield* files(join(path, child));
  } else if (st.isFile() && st.size <= 1048576 && extensions.has(extname(path).toLowerCase()))
    yield path;
}

export async function candidates(path, query, limit) {
  path = resolve(path);
  const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])].slice(0,32);
  if (!words.length) words.push(query.trim().toLowerCase());
  const best = [];
  const trim = () => best.sort((a,b) => b.hits-a.hits).splice(limit);
  for await (const file of files(path)) {
    let data;
    try { data = await readFile(file); }
    catch (e) { if (["EACCES","EPERM","ENOENT"].includes(e.code)) continue; throw e; }
    if (data.includes(0)) continue;
    const lines = data.toString("utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 24) {
      const excerpt = lines.slice(i,i+24).join("\n").slice(0,2200).toWellFormed();
      if (!excerpt.trim()) continue;
      const name = relative(path,file) || basename(file);
      const lower = (name + " " + excerpt).toLowerCase();
      best.push({file:name, line:i+1, excerpt, hits:words.filter(w => lower.includes(w)).length});
      if (best.length >= 2*limit) trim();
    }
  }
  trim();
  return best;
}

export async function run([path,query,...args], ctx) {
  if (!path || !query?.trim() || query.startsWith("--") || query.length > 2000) throw Error(help);
  let top = 10, limit = 100, dry = false;
  while (args.length) {
    const opt = args.shift();
    if (opt === "--dry-run") dry = true;
    else if (opt === "--top") top = Number(args.shift());
    else if (opt === "--candidates") limit = Number(args.shift());
    else throw Error(help);
  }
  if (![limit,top].every(n => Number.isInteger(n) && n >= 1 && n <= 500)) throw Error(help);
  const picks = await candidates(path,query,limit);
  if (dry) return { candidates: picks };
  if (!picks.length) return { matches: [] };
  const choices = Array.from({length:11},(_,i)=>String(10-i));
  const tasks = picks.map(({file,excerpt}) => validate({
    question:"Rate relevance to the following search from 0 (irrelevant) to 10 (exact match): "+query,
    text:JSON.stringify({file,excerpt}), choices }));
  const { config, limit: workerCount } = ctx;
  const jobs = planJobs(tasks, workerCount);
  let scores;
  try {
    scores = await runJobs(jobs, workerPool(workerCount), { config });
  } catch (e) {
    throw Error(publicError(e, config.home));
  }
  return { matches:picks.map((p,i) => ({...p,score:Number(scores[i])}))
    .filter(p=>p.score>0).sort((a,b)=>b.score-a.score).slice(0,top) };
}
