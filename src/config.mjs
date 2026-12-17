import { homedir } from "node:os";
import { join, isAbsolute, resolve, delimiter } from "node:path";
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  mkdirSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { randomUUID } from "node:crypto";

export const settingsPath = join(homedir(), ".lev", "config.json");
export const model = "gpt-6-luna";
export function profiles(home = homedir(), current = process.env.CODEX_HOME) {
  let entries;
  try {
    entries = readdirSync(home, { withFileTypes: true });
  } catch {
    entries = [];
  }
  const names = entries
    .filter((e) => {
      if (!/^\.codex(?:\d+|[-_].+)?$/.test(e.name)) return false;
      try {
        return (
          e.isDirectory() ||
          (e.isSymbolicLink() && statSync(join(home, e.name)).isDirectory())
        );
      } catch {
        return false;
      }
    })
    .map((e) => join(home, e.name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return [...new Set([current && resolve(current), ...names].filter(Boolean))];
}
export function settings(env = process.env, file = settingsPath) {
  let saved = {};
  try {
    saved = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT")
      throw Error("Cannot read " + file + ". Run lev setup to repair it.");
  }
  if (!saved || typeof saved !== "object" || Array.isArray(saved))
    throw Error("Invalid Lev configuration. Run lev setup.");
  if (
    ("home" in saved &&
      (typeof saved.home !== "string" || !isAbsolute(saved.home))) ||
    ("tier" in saved && !["standard", "priority"].includes(saved.tier))
  )
    throw Error("Invalid Lev configuration. Run lev setup.");
  const home = env.CODEX_HOME || saved.home || undefined;
  const tier = env.LUNA_SERVICE_TIER || saved.tier || undefined;
  return validate(home, tier);
}
export function validate(home, tier) {
  if (
    home &&
    (typeof home !== "string" ||
      !isAbsolute(home) ||
      (process.platform === "win32" && /^[\\/](?![\\/])/.test(home)) ||
      !statSync(home, { throwIfNoEntry: false })?.isDirectory())
  )
    throw Error(
      "Codex home must be an existing absolute directory. Check CODEX_HOME or run lev setup.",
    );
  if (tier && !["standard", "priority"].includes(tier))
    throw Error(
      "Set LUNA_SERVICE_TIER to standard or priority, or run lev setup.",
    );
  return { home, tier };
}
export function saveSettings({ home, tier }, file = settingsPath) {
  const dir = join(file, "..");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = file + "." + randomUUID();
  try {
    writeFileSync(temp, JSON.stringify({ home, tier }, null, 2) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}
export function codexCommand() {
  // Windows npm installs use a .cmd shim. Launch its JS entry without a shell.
  if (process.platform === "win32") {
    for (const part of (process.env.PATH || "").split(delimiter)) {
      const dir = part.trim().replace(/^"(.*)"$/, "$1");
      if (!isAbsolute(dir)) continue;
      const exe = join(dir, "codex.exe");
      if (existsSync(exe)) return [exe, []];
      const js = join(
        dir,
        "node_modules",
        "@openai",
        "codex",
        "bin",
        "codex.js",
      );
      if (existsSync(js)) return [process.execPath, [js]];
    }
  }
  return ["codex", []];
}
export function loginError(home) {
  return Error(
    "ChatGPT sign-in required. Run codex login and choose ChatGPT" +
      (home ? " with CODEX_HOME set to " + home : "") +
      ". Then restart Lev and run lev doctor.",
  );
}
export const missingCLI =
  "Codex CLI not found. Install @openai/codex and make codex available on PATH, then run lev doctor.";
export function diagnosticError(e, home) {
  if (e.code === "ENOENT") return Error(missingCLI);
  if (
    /\b401\b|unauthenticated|unauthorized|sign.in required|login required|not logged in|not authenticated|refresh.token|expired token|authentication failed/i.test(
      e.message,
    )
  )
    return loginError(home);
  return e;
}
