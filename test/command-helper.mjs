import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { writeFileSync, readFileSync } from "node:fs";
import { isolated, mockDesktop, cwd } from "./helpers.mjs";
export function cli(t) {
  const env = isolated(t);
  env.FAKE_CODEX = "ok";
  env.LUNA_SERVICE_TIER = "standard";
  mockDesktop(env.HOME);
  const path = file => join(env.HOME, file);
  const write = (file, data) => { writeFileSync(path(file), data); return path(file); };
  const read = file => readFileSync(path(file), "utf8");
  const run = (...args) => spawnSync(process.execPath,
    ["--import", "./test/mock-codex.mjs", "src/cli.mjs", ...args],
    { env, cwd, timeout: 20000, encoding: "utf8" });
  return { env, run, path, write, read };
}
