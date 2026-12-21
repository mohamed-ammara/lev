#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
  codexCommand,
  checkProfile,
  diagnosticError,
  environment,
  meteringEnabled,
  profileKey,
  profiles,
  requireCleanProfile,
  settings,
  settingsPath,
  saveSettings,
  validate,
} from "./config.mjs";
import { inspectAccount } from "./engine.mjs";
import { validateCacheDir } from "./result-cache.mjs";
import { workerLimit } from "./work-queue.mjs";
import { stats, statsProject } from "./stats.mjs";
import { finishMeter, logRecord } from "./meter.mjs";
import { version } from "./version.mjs";

async function doctor(config, limit) {
  meteringEnabled();
  checkProfile(config.home, true);
  const [command, args, source] = await codexCommand(undefined, config.home);
  try {
    const version = execFileSync(command, [...args, "--version"], {
      encoding: "utf8",
      env: environment(config.home),
      killSignal: "SIGKILL",
      timeout: 10000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    console.log(
      "Found " + version.trim() + (source ? " (" + source + ")" : ""),
    );
  } catch (e) {
    if (e.code === "ENOENT") throw diagnosticError(e);
    throw Error(
      source === "Desktop"
        ? "Could not start bundled Codex. Update Codex Desktop or install @openai/codex on PATH."
        : "Could not start Codex. Check codex --version and update the CLI.",
    );
  }
  console.log("Codex home    " + (config.home || "Codex default"));
  console.log("Service tier  " + (config.tier || "Codex default"));
  console.log("Worker limit  " + limit);
  await inspectAccount(config);
  console.log(
    "Signed in with ChatGPT. Codex lists gpt-6-luna with low reasoning effort.",
  );
}

async function setup(limit) {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const iter = lines[Symbol.asyncIterator]();
  async function ask(prompt) {
    process.stdout.write(prompt + " ");
    const { value, done } = await iter.next();
    if (done) throw Error("Setup cancelled. No changes saved.");
    return value.trim();
  }
  try {
    const dirs = profiles();
    console.log("1) Follow CODEX_HOME or the default Codex login");
    dirs.forEach((dir, i) => console.log(i + 2 + ") " + dir));
    const choice =
      (await ask("Choose a number or enter an absolute Codex directory [1]")) ||
      "1";
    const home = /^\d+$/.test(choice) ? dirs[Number(choice) - 2] : choice;
    if (!home && choice !== "1")
      throw Error("Unknown profile number. Run lev setup again.");
    const tier =
      (await ask("Service tier (standard, priority, inherit) [standard]")) ||
      "standard";
    const saved = { home, tier: tier === "inherit" ? undefined : tier };
    await doctor(
      validate(
        home || process.env.CODEX_HOME,
        saved.tier || process.env.LUNA_SERVICE_TIER,
      ),
      limit,
    );
    if (
      (home &&
        process.env.CODEX_HOME &&
        profileKey(home) !== profileKey(process.env.CODEX_HOME)) ||
      (saved.tier &&
        process.env.LUNA_SERVICE_TIER &&
        saved.tier !== process.env.LUNA_SERVICE_TIER)
    )
      console.log(
        "Environment variables override saved settings. Use the entry below to pin your selection in the client.",
      );
    const confirm = await ask("Save to " + settingsPath + "? [y/N]");
    if (!/^y(es)?$/i.test(confirm)) return console.log("No changes saved.");
    saveSettings(saved);
    const env = { CODEX_HOME: home, LUNA_SERVICE_TIER: saved.tier };
    if (process.env.LUNA_CACHE_DIR !== undefined)
      env.LUNA_CACHE_DIR = process.env.LUNA_CACHE_DIR;
    if (process.env.LUNA_METER !== undefined)
      env.LUNA_METER = process.env.LUNA_METER;
    if (process.env.LUNA_STATS !== undefined)
      env.LUNA_STATS = process.env.LUNA_STATS;
    if (process.env.LUNA_STATS === "1" && process.env.LUNA_PROJECT !== undefined)
      env.LUNA_PROJECT = process.env.LUNA_PROJECT;
    if (process.env.LUNA_REQUIRE_CLEAN_PROFILE !== undefined)
      env.LUNA_REQUIRE_CLEAN_PROFILE = process.env.LUNA_REQUIRE_CLEAN_PROFILE;
    if (process.env.LUNA_MAX_WORKERS !== undefined)
      env.LUNA_MAX_WORKERS = String(limit);
    const entry = {
      command: process.execPath,
      args: [fileURLToPath(new URL("./lev.mjs", import.meta.url))],
    };
    if (Object.values(env).some((value) => value !== undefined))
      entry.env = env;
    console.log(
      "Saved. Merge this entry into your MCP client configuration and restart the client.",
    );
    console.log(JSON.stringify({ mcpServers: { lev: entry } }, null, 2));
  } finally {
    lines.close();
  }
}

const [command, ...args] = process.argv.slice(2);
const extra = command === "stats" ? [] : args;
try {
  if (command !== "judge" && extra.length) throw Error("Unexpected arguments. Run lev --help.");
  if (["doctor", "setup", "judge"].includes(command)) {
    validateCacheDir(process.env.LUNA_CACHE_DIR);
    statsProject();
  }
  switch (command) {
    case undefined:
    case "serve":
      await import("./lev.mjs");
      break;
    case "judge": {
      meteringEnabled();
      requireCleanProfile();
      const { judgeFile } = await import("./file-judge.mjs");
      await judgeFile(extra, settings(), workerLimit(process.env.LUNA_MAX_WORKERS));
      break;
    }
    case "doctor":
      await doctor(settings(), workerLimit(process.env.LUNA_MAX_WORKERS));
      break;
    case "setup":
      meteringEnabled();
      requireCleanProfile();
      await setup(workerLimit(process.env.LUNA_MAX_WORKERS));
      break;
    case "stats": {
      console.log(JSON.stringify(await stats(args), null, 2));
      break;
    }
    case "--version":
    case "-v":
      console.log(version);
      break;
    case "--help":
    case "-h":
      console.log(
        "lev [serve]        Start the stdio MCP server\n" +
          "lev judge INPUT --column NAME --question TEXT --output FILE [--choices yes,no] [--checkpoint DIR]\n" +
          "lev doctor         Check Codex, ChatGPT login and Luna Low availability\n" +
          "lev setup          Select a profile and service tier, then print MCP configuration\n" +
          "lev stats [today|YYYY-MM-DD|all] [project]  Read saved usage totals\n" +
          "lev --version, -v  Print the Lev version",
      );
      break;
    default:
      throw Error("Unknown command. Run lev --help.");
  }
} catch (e) {
  if (command === "judge") logRecord("Lev: " + e.message);
  else console.error("Lev: " + e.message);
  process.exitCode = 1;
} finally {
  if (command === "judge") finishMeter();
}
