# Typed extraction with `batch_extract`

```json
{"items":["Acme is hiring remote developers."],"schema":{"company":"string","remote":"boolean","salary":"number|null"}}
```

An example `records` result is `[{"company":"Acme","remote":true,"salary":null}]`. Fields support `string`, `boolean`, `number` and their `|null` variants. Every key is required in the result. Choose nullable types for facts that can be absent. Check extracted values against the source before acting on them. Type validation cannot guarantee factual accuracy.

Use 1–16 fields and up to 250 values total per call (texts multiplied by fields). Field names start with an ASCII letter followed by letters, digits or underscores, up to 40 characters. The names `constructor` and `prototype` are reserved. Output strings are limited to 512 UTF-16 units. Model responses are checked against your schema, including missing, extra or duplicate fields. Extraction uses the existing worker pool and bypasses the local result cache.
