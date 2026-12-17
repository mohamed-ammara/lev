# Install Lev for the user

Configure the local MCP server in the app where the user asked for help. Do the work for them. Keep explanations short and ask only when you need a choice, permission, or sign-in.

## 1. Find the source

Use the open Lev folder if it contains `package.json` named `lev-mcp` and `src/lev.mjs`. Otherwise use [Lev on GitHub](https://github.com/mohamed-ammara/lev). Avoid similarly named npm packages.

Keep the source in a stable location. For a new download, clone the Lev repository into an unused directory such as `~/.lev/server` or extract its source ZIP there. Reuse an existing matching installation when possible. Preserve local edits and unrelated directories. There are no runtime dependencies to install.

## 2. Check the login and prerequisites

- Check `node --version` (22 or newer) and `codex --version`. If needed, help install [Node.js LTS](https://nodejs.org/en/download) and the [Codex CLI](https://developers.openai.com/codex/cli/) using an official method for the user's OS. Respect the host's permission prompts.
- From the Lev directory, run `node src/cli.mjs doctor` with `LUNA_SERVICE_TIER=standard` in the command environment. Use the user's usual Codex profile. If the intended profile is unclear or conflicts with a saved Lev preference, ask before switching. Keep the same profile for registration and verification.
- If sign-in is required, have the user complete `codex login` with ChatGPT locally and rerun the check. Never request, read or copy credentials. If Luna Low is unavailable, explain the issue and stop before registering.
- Skip the interactive setup wizard when configuring the client directly. The wizard prints a configuration for a human to copy.

## 3. Register one server

Use the current client's supported MCP configuration mechanism. If the target app is unclear, ask which app to configure. Check for an existing `lev` entry first. Keep a matching entry and ask before replacing a conflicting one. Preserve all other settings. Resolve the absolute executable and server paths from the Lev directory with these commands.

```sh
node -p "process.execPath"
node -p "require('node:path').resolve('src/lev.mjs')"
```

For **Codex CLI**, inspect `codex mcp get lev --json` locally. If the entry is absent, substitute the two paths above into this command. Keep the quotes for paths with spaces.

```sh
codex mcp add lev --env LUNA_SERVICE_TIER=standard -- "<absolute Node executable>" "<absolute path to src/lev.mjs>"
```

For **other clients**, register a local stdio server named `lev` with the Node executable as the command, the absolute server path as its only argument and `LUNA_SERVICE_TIER` set to `standard`. See the [JSON example](examples/mcp.json) for clients using `mcpServers`. Use the host's own registration tool when available. Only pin `CODEX_HOME` to an absolute directory when the user wants a specific profile. Make sure the client can find Codex on PATH.

## 4. Verify and hand back

Check the saved entry in the target client. For Codex CLI, run `codex mcp get lev --json` again and verify the command, arguments, tier and enabled state. Keep private configuration out of chat.

Confirm that the client discovers `judge` and `batch_judge`. If a restart is needed first, test the local server separately. Launch the configured command and send these newline-delimited messages to stdin, then close stdin.

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"lev-install-check","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
```

Check that response 1 identifies Lev and response 2 lists both tools. Discovery requires no live judgment. Skip live benchmarks and classification calls during installation.

Tell the user which app was configured, where Lev is installed, which checks passed, and whether they need to restart or open a new session. Distinguish local discovery from confirmation inside the app. If setup is incomplete, give the exact remaining step.
