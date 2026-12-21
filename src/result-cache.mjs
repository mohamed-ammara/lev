import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { checkProfile, model } from "./config.mjs";
import { version } from "./version.mjs";

const lifetime = 7 * 86400000;
let warned = false;
function warn() {
  if (!warned) console.error("Lev: cache unavailable. Continuing without it.");
  warned = true;
}

// One slot per 16-bit prefix bounds disk use. Check the entire digest on read.
// Store the choice index so even user-supplied labels stay out of the file.
async function lookup(dir, key, choices) {
  const file = join(dir, key.slice(0, 4) + ".json");
  try {
    const entry = JSON.parse(await readFile(file, "utf8"));
    const age = Date.now() - entry.time;
    if (entry.key === key && Number.isSafeInteger(entry.time) &&
        age >= 0 && age < lifetime && Number.isInteger(entry.index) &&
        entry.index >= 0 && entry.index < choices.length)
      return choices[entry.index];
  } catch (e) {
    if (e.code !== "ENOENT" && !(e instanceof SyntaxError)) warn();
  }
}

async function save(dir, key, index) {
  const file = join(dir, key.slice(0, 4) + ".json");
  const temp = file + "." + randomUUID();
  try {
    await writeFile(temp, JSON.stringify({ key, index, time: Date.now() }),
      { flag: "wx", mode: 0o600 });
    await rename(temp, file);
  } catch {
    await unlink(temp).catch(() => {});
    warn();
  }
}

export function cachedWorker(worker, root) {
  if (!root) return worker;
  if (!isAbsolute(root)) throw Error("LUNA_CACHE_DIR must be an absolute path");
  const dir = join(root, "lev-v1");
  return {
    close: () => worker.close(),
    async run(items, meter, config, signal, attempt) {
      checkProfile(config.home);
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 });
      } catch {
        warn();
        return worker.run(items, meter, config, signal, attempt);
      }
      const keys = items.map(({ question, text, choices }) =>
        createHash("sha256").update(JSON.stringify([
          version, model, "low", config.home || join(homedir(), ".codex"),
          config.tier, question, text, choices,
        ])).digest("hex"));
      const labels = [];
      const misses = new Map();
      for (const [i, key] of keys.entries()) {
        signal?.throwIfAborted();
        if (misses.has(key)) continue;
        labels[i] = await lookup(dir, key, items[i].choices);
        if (labels[i] === undefined) misses.set(key, i);
      }
      signal?.throwIfAborted();
      if (misses.size) {
        const pending = Array.from(misses.values(), i => items[i]);
        const raw = await worker.run(pending, meter, config, signal, attempt);
        const fresh = JSON.parse(raw);
        if (!Array.isArray(fresh) || fresh.length !== pending.length ||
            pending.some((item, i) => !item.choices.includes(fresh[i])))
          throw Error("Invalid batch answer");
        let n = 0;
        for (const [key, i] of misses) {
          signal?.throwIfAborted();
          labels[i] = fresh[n++];
          await save(dir, key, items[i].choices.indexOf(labels[i]));
        }
      }
      return JSON.stringify(keys.map((key, i) => labels[misses.get(key) ?? i]));
    },
  };
}
