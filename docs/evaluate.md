# Multi-criteria evaluation with `batch_evaluate`

```json
{"items":["The last two speakers of a language refuse to speak."],"criteria":[{"key":"original","question":"Unusual premise?"},{"key":"tone","question":"Dominant tone?","choices":["comic","serious"]}]}
```

The structured result has an `evaluations` array in input order, for example `[{"original":"yes","tone":"serious"}]`. Labels are strings. Omit choices for yes/no. Supply 2–20 criteria with distinct keys starting with a letter and containing up to 40 ASCII letters, digits or underscores. The keys `constructor` and `prototype` are reserved.

Each text and criterion pair is one judgment. A single MCP call can contain up to 10,000 judgments across at most 5,000 texts. The worker scheduler may repeat text across criteria. Progress counts judgments.

Lev checks the potential reply size before starting work. Long keys and labels appear in both the structured result and its text copy. Split the input if the reply could exceed 2 MiB.
