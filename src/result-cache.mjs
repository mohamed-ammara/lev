import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { checkProfile, localPath, model, settings } from "./config.mjs";
import { logRecord } from "./meter.mjs";
import { version } from "./version.mjs";

const lifetime = 7 * 86400000;
const bucketLimit = 16;
let warned = false;
function warn() {
  if (!warned) logRecord("Lev: cache unavailable. Continuing without it.");
  warned = true;
}

// Shard into 256 subdirectories of 256 multi-entry buckets (16 entries/bucket)
// so large batches do not self-evict on 16-bit prefix collisions or flood one
// directory. Store choice indices so user-supplied labels stay out of disk files.
function slotPath(dir, key) {
  return { sub: join(dir, key.slice(0, 2)), file: join(dir, key.slice(0, 2), key.slice(2, 4) + ".json") };
}

async function readBucket(file) {
  try {
    const data = JSON.parse(await readFile(file, "utf8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch (e) {
    if (e.code !== "ENOENT" && !(e instanceof SyntaxError)) warn();
    return {};
  }
}

async function lookup(dir, key, choices) {
  const { file } = slotPath(dir, key);
  const bucket = await readBucket(file);
  const entry = Object.hasOwn(bucket, key) ? bucket[key] : undefined;
  if (!entry || !Number.isSafeInteger(entry.time)) return;
  const age = Date.now() - entry.time;
  if (age >= 0 && age < lifetime && Number.isInteger(entry.index) &&
      entry.index >= 0 && entry.index < choices.length)
    return choices[entry.index];
}

async function save(dir, key, index) {
  const { sub, file } = slotPath(dir, key);
  const temp = file + "." + randomUUID();
  try {
    await mkdir(sub, { recursive: true, mode: 0o700 });
    const now = Date.now();
    const bucket = await readBucket(file);
    const valid = Object.entries(bucket)
      .filter(([k, e]) => k !== key && /^[a-f0-9]{64}$/.test(k) &&
        e && Number.isSafeInteger(e.time) && Number.isInteger(e.index) && e.index >= 0 &&
        now - e.time >= 0 && now - e.time < lifetime)
      .sort((a, b) => b[1].time - a[1].time)
      .slice(0, bucketLimit - 1);
    valid.unshift([key, { index, time: now }]);
    await writeFile(temp, JSON.stringify(Object.fromEntries(valid)),
      { flag: "wx", mode: 0o600 });
    await rename(temp, file);
  } catch {
    await unlink(temp).catch(() => {});
    warn();
  }
}

export function cacheKey({ question, text, choices }, config) {
  return createHash("sha256").update(JSON.stringify([
    version, model, "low", config.home || join(homedir(), ".codex"),
    config.tier, question, text, choices,
  ])).digest("hex");
}

export function validateCacheDir(root) {
  if (root && !localPath(root)) throw Error("LUNA_CACHE_DIR must be an absolute local path");
}

// Both preflight and execution inspect the same worker group. Preflight
// must neither create the cache directory nor populate any slots.
export async function cachePlan(items, config, root, signal) {
  validateCacheDir(root);
  const dir = join(root, "lev-v2");
  const keys = items.map(item => cacheKey(item, config));
  const labels = new Map();
  const misses = new Map();
  for (const [i, key] of keys.entries()) {
    signal?.throwIfAborted();
    if (misses.has(key) || labels.has(key)) continue;
    const hit = await lookup(dir, key, items[i].choices);
    if (hit === undefined) misses.set(key, i);
    else labels.set(key, hit);
  }
  signal?.throwIfAborted();
  const pending = Array.from(misses.values(), i => items[i]);
  return { keys, labels, misses, pending };
}

export function cachedWorker(worker, root) {
  if (!root) return worker;
  validateCacheDir(root);
  const dir = join(root, "lev-v2");
  return {
    close: () => worker.close(),
    async run(items, meter, config = settings(), signal, attempt) {
      signal?.throwIfAborted();
      checkProfile(config.home);
      if (config.bypassCache) return worker.run(items, meter, config, signal, attempt);
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 });
      } catch {
        warn();
        signal?.throwIfAborted();
        return worker.run(items, meter, config, signal, attempt);
      }
      const { keys, labels, misses, pending } = await cachePlan(items, config, root, signal);
      if (misses.size) {
        // The scheduler completes every row, but calibration must count only
        // distinct misses sent to the model. Never invent missing telemetry.
        const report = info => meter?.({ ...info, liveItems: pending.length });
        const raw = await worker.run(pending, report, config, signal, attempt);
        const fresh = JSON.parse(raw);
        if (!Array.isArray(fresh) || fresh.length !== pending.length ||
            pending.some((item, i) => !item.choices.includes(fresh[i])))
          throw Error("Invalid batch answer");
        let n = 0;
        for (const [key, i] of misses) {
          const label = fresh[n++];
          labels.set(key, label);
          // A deadline during best-effort writes must not discard a paid result.
          if (!signal?.aborted) await save(dir, key, items[i].choices.indexOf(label));
        }
      } else {
        // Internal accounting only. No Codex turn or stderr usage event.
        meter?.({ cacheOnly: true, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 });
      }
      return JSON.stringify(keys.map(key => labels.get(key)));
    },
  };
}
