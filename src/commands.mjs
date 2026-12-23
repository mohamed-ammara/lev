import { readdirSync } from "node:fs";
import { settings, requireCleanProfile, meteringEnabled } from "./config.mjs";
import { statsProject } from "./stats.mjs";
import { validateCacheDir } from "./result-cache.mjs";
import { workerLimit } from "./work-queue.mjs";
import { close } from "./engine.mjs";

const names = readdirSync(new URL(".", import.meta.url), { withFileTypes: true })
  .filter(f => f.isFile() && /^command-[a-z]+[.]mjs$/.test(f.name))
  .map(f => f.name.slice(8, -4)).sort();
export const hasCommand = name => names.includes(name);
export function commands() { return names.join(", "); }

export function commandContext(method, source = "cli") {
  return {
    get config() {
      meteringEnabled();
      requireCleanProfile();
      statsProject();
      validateCacheDir(process.env.LUNA_CACHE_DIR);
      return { ...settings(), source, method };
    },
    get limit() { return workerLimit(process.env.LUNA_MAX_WORKERS); },
  };
}

export async function dispatch(name, args) {
  if (!names.includes(name)) return false;
  const command = await import("./command-" + name + ".mjs");
  if (args[0] === "--help") {
    if (args.length !== 1) throw Error("Unexpected arguments. Run lev --help.");
    console.log("lev " + command.help);
  } else {
    try {
      const value = await command.run(args, commandContext(name));
      if (value !== undefined) console.log(JSON.stringify(value));
    } finally {
      close();
    }
  }
  return true;
}
