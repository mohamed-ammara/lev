import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
// Direct worker and scheduler tests also run inside the test process.
delete process.env.LUNA_CACHE_DIR;
delete process.env.LUNA_STATS;
delete process.env.LUNA_PROJECT;
export const cwd = fileURLToPath(new URL("../", import.meta.url));
export const hello = {
  jsonrpc: "2.0",
  id: 0,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    clientInfo: { name: "test", version: "1" },
    capabilities: {},
  },
};
export const handshake =
  JSON.stringify(hello) +
  "\n" +
  JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) +
  "\n";
export function cleanEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (
      /^(FAKE_CODEX|EXPECT_HOME|TRACE|LUNA_CACHE_DIR|LUNA_MAX_WORKERS|LUNA_REQUIRE_CLEAN_PROFILE|LUNA_METER|LUNA_STATS|LUNA_PROJECT|NODE_OPTIONS)$/i.test(
        key,
      )
    )
      delete env[key];
  return env;
}
export function mockDesktop(root) {
  if (process.platform !== "win32")
    return writeFileSync(join(root, "codex"), "", { mode: 0o755 });
  const dir = join(root, "app", "resources");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "codex.exe"), "");
}
export function isolated(t) {
  const home = mkdtempSync(join(tmpdir(), "lev-offline-"));
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  return {
    ...cleanEnv(),
    USERPROFILE: home,
    HOME: home,
    CODEX_HOME: "",
    LUNA_SERVICE_TIER: "",
    NODE_OPTIONS: "",
  };
}
