<p align="center"><img src="assets/icon.svg" width="88" height="88" alt=""></p>

# Lev

Lev is a local [Model Context Protocol](https://modelcontextprotocol.io/) server for classifying text with GPT-6 Luna through the Codex CLI. Give it a question and a list of allowed answers. Lev returns one label per item, in the order you supplied them.

Use it to route support tickets, filter documents, or check whether a request includes a deadline. Lev runs over stdio, has no runtime npm dependencies, and uses your existing ChatGPT login in Codex.

## Install with your AI assistant

Copy this into Codex, Claude Code, Cursor, or another assistant that can run commands on your computer.

```text
Install Lev from https://github.com/mohamed-ammara/lev in this app.
Follow the repository's INSTALL.md using my usual Codex login.
Verify both tools and tell me if I need to restart.
```

You'll need a ChatGPT account with access to Luna in Codex. If you need to sign in, do it in Codex. Never paste passwords or tokens into chat.

[See what the assistant will do](INSTALL.md) · [Set it up yourself](#manual-setup)

## Lev vs Jev

**Cost.** Lev uses your existing ChatGPT login in Codex. Live calls count toward your plan's usage limits. [TypeSafe's direct API pricing](https://typesafe.ai/pricing) lists Jev at **$0.042 per million input tokens** with free output. As of December 17, 2026, the [Jev 1.16 launch discount](https://typesafe.ai/blog/jev-1-16) brings `jev-1.16.0` to **$0.021 per million** through December 31, 2026 UTC. At 500 billable input tokens per decision, 1,000 decisions would cost $0.021 at the standard rate or $0.0105 during the promotion.

**Accuracy.** We scored the same 1,000 examples from [Open System One Bench](https://huggingface.co/datasets/dylantom2012/open-system-one-bench), with 250 each from SST-2, Emotion, AG News and Banking77. The published Jev predictions predate 1.16. They cannot establish how Lev compares with that release.

| System | Label options | Correct per 1,000 | Accuracy |
| --- | --- | ---: | ---: |
| Lev · Luna Low | Label names | 792 | 79.2% |
| Lev · Luna Low | Label descriptions | 798 | 79.8% |
| Jev · archived predictions | Label names | 788 | 78.8% |
| Jev · archived predictions | Label descriptions | 794 | 79.4% |

Lev scores are averages of two runs per format on the same examples. Jev scores come from one archived prediction set per format. The four-answer gap in each comparison is too small to establish a winner.

**Speed and token use.** Lev averaged **16.47 seconds** with names and **34.96 seconds** with descriptions, including startup, using ten parallel batches of 100. Descriptions gained six correct answers per 1,000 on average and used 28.4% more total tokens. Lev returns the full selected description, which increased output length. See the [per-dataset results and token counts](benchmarks/README.md#label-names-vs-descriptions).

The [independent Jev benchmark](https://github.com/zhlei07/open-system-one) reported **381 ms median latency per request**, largely due to network travel time. We have no matching Jev 1.16 batch timing, so these figures cannot establish a speed advantage.

[Reproduce the sample and check the scores](benchmarks/README.md#rebuilding-the-public-sample)

## Manual setup

1. Install Node.js 22 or newer and the [Codex CLI](https://developers.openai.com/codex/cli/). Run `codex login` and choose ChatGPT if you aren't already signed in. You'll need an account with access to `gpt-6-luna`.
2. From the downloaded project directory, run `npm run setup`. Press Enter to follow your usual Codex login and Enter again for standard service. Type `y` to save after the checks pass.
3. Merge the printed entry into your MCP client configuration and restart the client. Keep the project directory in place because the entry uses absolute paths.

Run `npm run doctor` anytime to check the CLI, ChatGPT login and Luna Low model listing. This check sends no judgment and cannot guarantee a live request will succeed. For a shell shortcut, optionally run `npm link` from the checkout to make `lev setup`, `lev doctor` and `lev serve` available.

### Choosing a Codex account

Lev uses your own Codex login. Setup lists candidate directories such as `~/.codex`, `~/.codex2` and `~/.codex-work`. Pick one or type an absolute directory to pin a profile. Only the selected profile is checked. If it needs a login, set `CODEX_HOME` to that directory in your shell, run `codex login` with ChatGPT, then rerun setup. API-key-only logins are unsupported.

Setup saves only explicit profile and tier choices to `~/.lev/config.json`. It leaves sign-in and client configuration to you. **Environment variables take precedence over saved preferences**, followed by Codex defaults. A client may inherit different variables from your shell. If you change profiles, replace any pinned values in the client's entry and restart it. Choose option 1 and tier `inherit` to clear saved overrides.

### Manual configuration

You can skip setup and use this example with the absolute path to your checkout. On Windows, a path like `C:/projects/lev/src/lev.mjs` works.

```json
{
  "mcpServers": {
    "lev": {
      "command": "node",
      "args": ["/absolute/path/to/lev/src/lev.mjs"],
      "env": { "LUNA_SERVICE_TIER": "standard" }
    }
  }
}
```

Restart the client and check that it discovers `judge` and `batch_judge`. The client needs `codex` on PATH and either an absolute Node.js executable path or `node` on PATH. The server waits for MCP messages on stdin, so a silent terminal after `node src/lev.mjs` is expected.

## Tools

### `judge`

Supply a nonempty `question`, a string `text`, and optionally 2–100 distinct string `choices`. The default choices are `["yes", "no"]`.

```json
{
  "question": "Where should this ticket go?",
  "text": "My card was charged twice.",
  "choices": ["billing", "sales", "access"]
}
```

An example response is `billing`.

### `batch_judge`

Supply 1–10,000 independent items. Each item uses the same fields as `judge` and can have its own choices.

```json
{
  "items": [
    {"question": "Is there a deadline?", "text": "Review PR 7."},
    {"question": "Is there a deadline?", "text": "Send the draft by Friday."}
  ]
}
```

An example response is `["no", "yes"]`, returned as JSON in the MCP text content. Lev checks that every answer belongs to its item's choices. A valid label can still be factually wrong. Lev does not produce calibrated probabilities.

## How batching works

Lev queues tool calls and runs up to ten Codex workers within each call. Each worker reuses one Codex process and creates an ephemeral thread for each batch. Lev captures the profile path and tier when it accepts each call, including queued calls. Changing the login within the same directory requires a restart. All items use the same general instructions. Include any task-specific criteria directly in the question.

For 1,000 short items, the [scheduler](src/work-queue.mjs) uses ten batches of 100. Each batch contains at most 500 items. Workers take the next available batch as they finish. Lev splits by size before assigning workers. Twenty 30 KiB texts can therefore run in five parallel batches of four. Lev allows 4,096 characters per question, 32,768 per text and 256 per choice. The planner budgets 128 KiB of encoded input including an allowance for keys, 15,000 bytes of encoded choice sets and 1,000 enum entries per batch. Identical choice sets count once. A single item that exceeds these budgets is rejected before any inference.

Lev supports MCP revisions `2025-06-18` and `2025-11-25`. Complete the initialize request and send `notifications/initialized` before listing or calling tools. Both tools return text plus structured output under `label` or `labels`. Send a progress token for item counts after each batch. Pings and tool discovery remain responsive during inference. Cancellation removes queued work or stops active workers. Already submitted work can still consume account usage.

Lev rejects invalid UTF-8 and unpaired Unicode surrogates in classification inputs. It pauses input while the client drains a full output stream. Cancelling a queued request immediately releases its ID, slot and byte reservation. Each input line may contain up to 8 MiB. Lev accepts up to 32 outstanding calls totaling 16 MiB and rejects calls whose worst-case encoded reply exceeds a 2 MiB budget. Split oversized calls and retry busy responses after earlier work finishes. Progress tokens and request IDs may be integers or strings up to 256 UTF-16 units.

Closing stdin drains accepted calls for piped clients. Send cancellation before disconnecting to stop work, or terminate Lev with SIGINT or SIGTERM. An abrupt process kill bypasses cleanup.

Workers time out after 90 seconds for up to 25 items, then 180–300 seconds depending on batch size. Allow extra client time for multiple batches. A failed batch stops new assignments and Lev waits for work in flight. It returns an error without partial results or automatic retries. Split large calls when working with long texts or tight timeouts.

## Configuration and privacy

| Environment variable | Behavior |
| --- | --- |
| `CODEX_HOME` | Inherits the client's Codex profile. Set an absolute directory to select a specific profile. |
| `LUNA_SERVICE_TIER` | `standard` or `priority`. Falls back to the saved tier, then Codex. |
| `LUNA_METER` | Set to `1` to write per-request token counts and tier to stderr. Leave unset to disable. |

Lev sends your text, questions and choices to OpenAI through Codex. Live calls consume account usage. Use only data you have permission to send. Keep credentials out of MCP configuration and Git. Workers use read-only temporary workspaces and request low reasoning effort.

Lev uses the experimental Codex app-server interface. It reads the bundled model catalog once per active profile and uses a temporary catalog to disable code-only tooling when needed. It leaves the installed catalog unchanged. Development used Codex CLI 0.178.0 on Windows. CLI changes may affect compatibility. Lev is an independent project.

## Development

- [Contributing and offline tests](CONTRIBUTING.md)
- [Benchmark instructions and results](benchmarks/README.md)
- [Example MCP configuration](examples/mcp.json)

The original `luna.mjs` entry point remains available for existing configurations.

## Troubleshooting

- If the client cannot launch Codex, check its PATH and run `npm run doctor`. On Windows use a native executable or the standard npm installation. Some wrapper scripts may be unsupported.
- If the catalog check fails, update Codex and check `codex debug models --bundled`. If Luna is missing, check your sign-in and account access.
- If you move the checkout or Node executable, rerun setup to generate new paths.

## Release and license

Lev is distributed from source. The package stays private to prevent accidental npm publication. See the [MIT license](LICENSE), [security guidance](SECURITY.md) and [changelog](CHANGELOG.md).
