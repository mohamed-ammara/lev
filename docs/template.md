# Versioned judgment templates

Save `{"column":"overview","question":"Is it unusual?","choices":["keep","drop"]}` as task.json. Run `lev template create movie task.json` and repeat to create immutable revisions under ~/.lev/templates. Names use lowercase ASCII letters, digits, underscores and hyphens, starting with a letter. Omit choices for yes/no. Keep private prompts out of shared templates.

Use `lev template list`, `lev template show movie@1` or `lev template run movie@1 movies.csv labels.csv`. Omit the version for latest. Share the JSON definition or redirect show to a file for a portable copy. Use the file judge's matching formats and fresh output names.

## Banking77 and Emotion examples

Both templates read a column called `text`. From the repository root, save the definitions you want to use.

```sh
lev template create banking77 examples/banking77.json
lev template create emotion examples/emotion.json
```

Use the revision ID printed by each command. The examples below assume the first revision. The estimate runs locally. The two classification commands consume account usage.

```sh
lev estimate tickets.csv --template banking77@1
lev template run banking77@1 tickets.csv intents.csv
lev template run emotion@1 messages.csv feelings.csv
```

The [Banking77 template](../examples/banking77.json) distinguishes incoming funds missing from the account, a transfer still processing, a recipient waiting for money and a general timing question. Some labels follow dataset conventions. For example, finding a card PIN maps to `get physical card`. Check those conventions against your own support categories.

The [Emotion template](../examples/emotion.json) classifies explicit feeling words. It looks for cues such as tenderness, loyalty or longing before choosing `love`. It can classify a negated feeling by the literal term, so avoid using it to infer someone's emotional state.

For MCP, copy the template's `question` and ordered `choices` into each `batch_judge` item and supply its `text`. Omit the CLI-only `column` field. Neither template changes how Lev handles other questions.
