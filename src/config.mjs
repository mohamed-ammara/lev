import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join, isAbsolute, resolve, delimiter } from "node:path";
import {
  accessSync,
  constants,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  mkdirSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { EncodedInputError } from "./limits.mjs";

export const settingsPath = join(homedir(), ".lev", "config.json");
export const model = "gpt-6-luna";
export function meteringEnabled() {
  const value = process.env.LUNA_METER ?? "1";
  if (value !== "0" && value !== "1")
    throw Error("Set LUNA_METER to 0 or 1.");
  return value === "1";
}
export const globalInstructions =
  "Codex profile may supply global instructions. Select a CODEX_HOME without AGENTS.md or AGENTS.override.md for Lev.";

export function requireCleanProfile() {
  const value = process.env.LUNA_REQUIRE_CLEAN_PROFILE ?? "0";
  if (value !== "0" && value !== "1")
    throw Error("Set LUNA_REQUIRE_CLEAN_PROFILE to 0 or 1.");
  return value === "1";
}

// Codex reads global instructions on every turn even with project docs disabled.
// Check metadata only. Never edit a profile or copy its credentials.
export function checkProfile(home, warn = false) {
  const strict = requireCleanProfile();
  if (!warn && !strict) return;
  const dir = home || join(homedir(), ".codex");
  for (const name of ["AGENTS.override.md", "AGENTS.md"]) {
    try {
      if (!statSync(join(dir, name), { throwIfNoEntry: false })?.isFile())
        continue;
    } catch {
      // If the profile cannot be checked, do not claim it is clean.
    }
    if (strict) throw Error(globalInstructions);
    console.error("Warning: " + globalInstructions);
    return;
  }
}

export function environment(home) {
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (
      /^(OPENAI_|CODEX_API_KEY|CODEX_THREAD_ID|T3CODE_|CODEX_HOME$)/i.test(key)
    )
      delete env[key];
  if (process.platform !== "win32" && env.PATH)
    env.PATH = env.PATH.split(":").filter(isAbsolute).join(":");
  if (home) env.CODEX_HOME = home;
  return env;
}

// On POSIX, link/.. follows the symlink before ascending. path.join and
// path.resolve would drop both components without consulting the filesystem.
function profilePath(path) {
  return process.platform !== "win32" && path.split("/").includes("..")
    ? realpathSync.native(path)
    : path;
}

export function profileKey(path) {
  try {
    const absolute = resolve(profilePath(path));
    return process.platform === "win32" ? absolute.toLowerCase() : absolute;
  } catch {
    // A stale environment override cannot match a valid setup selection.
    return undefined;
  }
}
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
  const paths = new Map();
  for (const dir of names) paths.set(profileKey(dir), dir);
  if (current && isAbsolute(current)) {
    try {
      if (statSync(current).isDirectory()) {
        const dir = resolve(profilePath(current));
        paths.delete(profileKey(dir));
        return [dir, ...paths.values()];
      }
    } catch {
      // Missing or inaccessible profiles are never offered as choices.
    }
  }
  return [...paths.values()];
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
    Object.keys(saved).some((key) => key !== "home" && key !== "tier") ||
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
      home.includes("\0") ||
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
  return { home: home ? profilePath(home) : undefined, tier };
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
// Only trust the registered Store package. Its versioned directory can change.
export const desktopQuery = [
  "$ErrorActionPreference = 'Stop'",
  "try { [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false) } catch {}",
  "$env:PSModulePath = $PSHOME + '\\Modules'",
  "Get-AppxPackage -Name OpenAI.Codex | Where-Object { " +
    "$_.PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0' -and " +
    "$_.Status -eq 'Ok' -and !$_.IsDevelopmentMode -and " +
    "$_.SignatureKind -eq 'Store' -and $_.InstallLocation " +
    "} | Sort-Object { [version]$_.Version } -Descending | " +
    "Select-Object -First 1 -ExpandProperty InstallLocation",
].join("; ");

export function localPath(path) {
  if (!path || /[\r\n\0]/.test(path)) return false;
  return process.platform === "win32"
    ? /^[a-z]:[\\/]/i.test(path)
    : isAbsolute(path);
}

export const discoveryFailed =
  "Windows could not check Codex Desktop. Retry lev doctor or install @openai/codex on PATH.";

function desktopLocation(signal, home) {
  const root = process.env.SystemRoot;
  if (!localPath(root)) return;
  const powershell = join(
    root,
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  return new Promise((resolve, reject) => {
    execFile(
      powershell,
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-InputFormat",
        "None",
        "-Command",
        desktopQuery,
      ],
      {
        env: environment(home),
        windowsHide: true,
        timeout: 10000,
        maxBuffer: 8192,
        encoding: "utf8",
        signal,
        killSignal: "SIGKILL",
      },
      (error, stdout) => {
        if (signal?.aborted) return reject(signal.reason);
        if (error) return reject(Error(discoveryFailed));
        resolve(stdout.trim());
      },
    );
  });
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    // Inaccessible or missing PATH entries cannot supply an executable.
    return false;
  }
}

// Read only pnpm's relative package target. Never execute or expand a .cmd file.
function pnpmCodex(dir) {
  const shim = join(dir, "codex.cmd");
  try {
    const info = statSync(shim);
    if (!info.isFile() || info.size > 65536) return;
    const script = readFileSync(shim, "utf8").replaceAll("\\", "/");
    const target = script.match(
      /^\s*node\s+"%~dp0\/(global\/5(?:\/(?:node_modules\/)?\.pnpm\/@openai\+codex@[\w.+@-]+)?|\.\.\/global\/v11\/[a-f0-9]{64})\/node_modules\/@openai\/codex\/bin\/codex\.js"\s+%\*\s*$/im,
    )?.[1];
    if (!target || (target.startsWith("../") && !/[\\/]bin[\\/]*$/i.test(dir)))
      return;
    const js = join(dir, target, "node_modules/@openai/codex/bin/codex.js");
    if (isFile(js)) return js;
  } catch {
    // Missing or inaccessible shim. Keep searching PATH.
  }
}

// Own the native process directly when an npm/pnpm launcher would otherwise
// exit before its worker. Never target a departed launcher's PID for cleanup.
function windowsPackageCommand(js) {
  const arch = process.arch;
  if (arch === "x64" || arch === "arm64") {
    const target = (arch === "x64" ? "x86_64" : "aarch64") + "-pc-windows-msvc";
    const platform = "codex-win32-" + arch;
    // Resolve pnpm's package link before looking for its sibling dependency.
    let root;
    try {
      root = join(realpathSync.native(js), "../..");
    } catch {
      return [process.execPath, [js]];
    }
    for (const pkg of [
      join(root, "node_modules", "@openai", platform),
      join(root, "..", platform),
      root,
    ]) {
      for (const bin of ["bin", "codex"]) {
        const exe = join(pkg, "vendor", target, bin, "codex.exe");
        if (isFile(exe)) return [exe, []];
      }
    }
  }
  // Keep launcher compatibility for other package layouts.
  return [process.execPath, [js]];
}

export async function windowsCodex(path, locate = desktopLocation) {
  for (const part of path.split(delimiter)) {
    const dir = part.trim().replace(/^"(.*)"$/, "$1");
    if (!localPath(dir)) continue;
    const exe = join(dir, "codex.exe");
    if (isFile(exe)) return [exe, []];
    // Resolve npm and pnpm installations without executing a .cmd shim.
    const js = join(dir, "node_modules", "@openai", "codex", "bin", "codex.js");
    if (isFile(js)) return windowsPackageCommand(js);
    const pnpm = pnpmCodex(dir);
    if (pnpm) return windowsPackageCommand(pnpm);
  }
  const location = await locate();
  if (localPath(location)) {
    const bundled = join(location, "app", "resources", "codex.exe");
    if (isFile(bundled)) return [bundled, [], "Desktop"];
  }
  throw Error(missingCLI);
}

// Ignore relative PATH entries: workers change directory before execution.
export function posixCodex(path) {
  for (const dir of path.split(":")) {
    if (!dir.startsWith("/")) continue;
    const exe = join(dir, "codex");
    if (!isFile(exe)) continue;
    try {
      accessSync(exe, constants.X_OK);
      return [exe, []];
    } catch {
      // Continue to the next executable on PATH.
    }
  }
  throw Error(missingCLI);
}

// Lev serializes MCP calls. All workers in one call share its abort signal.
let discovery, cachedCommand;
export function codexCommand(signal, home) {
  signal?.throwIfAborted();
  // npm and pnpm launch Node with a script that may disappear on upgrade.
  if (cachedCommand && isFile(cachedCommand[1][0] ?? cachedCommand[0]))
    return cachedCommand;
  if (process.platform !== "win32")
    return (cachedCommand = posixCodex(process.env.PATH || ""));
  discovery ??= windowsCodex(process.env.PATH || "", () =>
    desktopLocation(signal, home),
  )
    .then((command) => {
      signal?.throwIfAborted();
      cachedCommand = command;
      return command;
    })
    .finally(() => {
      discovery = undefined;
    });
  return discovery;
}

export function loginError(home) {
  return Error(
    "ChatGPT sign-in required. " +
      (process.platform === "win32" && !home
        ? "Sign in to Codex Desktop or run "
        : "Run ") +
      "codex login and choose ChatGPT" +
      (home ? " with CODEX_HOME set to " + home : "") +
      ". Then restart Lev and run lev doctor.",
  );
}
export const missingCLI =
  "Codex CLI not found. Install @openai/codex on PATH" +
  (process.platform === "win32" ? " or install/update Codex Desktop" : "") +
  ", then run lev doctor.";
export function authenticationFailure(message) {
  return (
    typeof message === "string" &&
    /\b(?:http(?:\/\d(?:\.\d)?)?|status(?: code)?)[: =]+401\b|unauthenticated|unauthorized|sign.in required|login required|not logged in|not authenticated|refresh.token|expired token|authentication failed/i.test(
      message,
    )
  );
}
export function diagnosticError(e, home) {
  if (e.code === "ENOENT") return Error(missingCLI);
  if (authenticationFailure(e.message)) return loginError(home);
  return e;
}

// Export the same fixed diagnostic vocabulary to the offline benchmark planner.
const cliLogin = "ChatGPT sign-in required. Run codex login for the selected profile, then lev doctor.";
const desktopLogin = "ChatGPT sign-in required. Sign in to Codex Desktop or run codex login, then lev doctor.";
const unknownFailure = "Judgment failed. Check your profile and run lev doctor.";
export const publicMessages = [
  cliLogin,
  desktopLogin,
  unknownFailure,
  "Invalid LUNA_PROJECT",
  "Set LUNA_STATS to 0 or 1.",
  "Invalid Lev settings. Check the profile and run lev setup.",
  "Codex usage limit reached. Check your plan and limits.",
  "Token budget reached",
  "Duration budget reached",
  "Cannot continue without token usage",
  "Codex rate limit reached. Try again later.",
  "Codex service temporarily unavailable.",
  "Codex connection failed.",
  missingCLI,
  globalInstructions,
  discoveryFailed,
  "Luna timed out",
  "Invalid batch JSON",
  "Invalid batch answer",
  "Invalid Codex response",
  "Unexpected Codex worker settings",
  "Codex worker stream failed",
  "Invalid batch answer count",
  "Unexpected service tier",
  "Invalid Codex completion",
  "Requested Luna unavailable",
  "Codex stopped. Check the CLI version and login.",
  "Codex request failed. Check access and run lev doctor.",
  "Cannot load the bundled model catalog. Update the Codex installation and rerun lev doctor.",
];

export function publicError(e, home) {
  if (e instanceof EncodedInputError) return e.message;
  const message = e?.message;
  if (typeof message === "string" && message.startsWith("ChatGPT sign-in required."))
    return process.platform === "win32" && !home ? desktopLogin : cliLogin;
  return publicMessages.includes(message) ? message : unknownFailure;
}
