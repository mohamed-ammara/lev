import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join, isAbsolute, resolve, delimiter } from "node:path";
import {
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

function localPath(path) {
  if (!path || /[\r\n\0]/.test(path)) return false;
  return process.platform === "win32"
    ? /^[a-z]:[\\/]/i.test(path)
    : isAbsolute(path);
}

export const discoveryFailed =
  "Windows could not check Codex Desktop. Retry lev doctor or install @openai/codex on PATH.";

function desktopLocation(signal) {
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
      /^\s*node\s+"%~dp0\/(global\/5(?:\/\.pnpm\/@openai\+codex@[\w.+-]+)?|\.\.\/global\/v11\/[a-f0-9]{64})\/node_modules\/@openai\/codex\/bin\/codex\.js"\s+%\*\s*$/im,
    )?.[1];
    if (!target || (target.startsWith("../") && !/[\\/]bin[\\/]*$/i.test(dir))) return;
    const js = join(dir, target, "node_modules/@openai/codex/bin/codex.js");
    if (isFile(js)) return js;
  } catch {
    // Missing or inaccessible shim. Keep searching PATH.
  }
}

export async function windowsCodex(path, locate = desktopLocation) {
  for (const part of path.split(delimiter)) {
    const dir = part.trim().replace(/^"(.*)"$/, "$1");
    if (!localPath(dir)) continue;
    const exe = join(dir, "codex.exe");
    if (isFile(exe)) return [exe, []];
    // Windows npm installs use a .cmd shim. Launch the JS entry directly.
    const js = join(dir, "node_modules", "@openai", "codex", "bin", "codex.js");
    if (isFile(js)) return [process.execPath, [js]];
    const pnpm = pnpmCodex(dir);
    if (pnpm) return [process.execPath, [pnpm]];
  }
  const location = await locate();
  if (localPath(location)) {
    const bundled = join(location, "app", "resources", "codex.exe");
    if (isFile(bundled)) return [bundled, [], "Desktop"];
  }
  throw Error(missingCLI);
}

// Lev serializes MCP calls. All workers in one call share its abort signal.
let discovery, cachedCommand;
export function codexCommand(signal) {
  signal?.throwIfAborted();
  if (process.platform !== "win32") return ["codex", []];
  // npm and pnpm launch Node with a script that may disappear on upgrade.
  if (cachedCommand && isFile(cachedCommand[1][0] ?? cachedCommand[0]))
    return cachedCommand;
  discovery ??= windowsCodex(process.env.PATH || "", () =>
    desktopLocation(signal),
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
