# Semantic filtering

`lev filter movies.csv --column overview --question "Is there a mystery?" --output picks.csv --checkpoint ./progress`

The CLI streams CSV and JSONL or reads a bounded JSON array using the same limits as `lev judge`. It keeps yes rows in order, preserves columns and reports rows and matches. Only the selected text is submitted with the question. Use an unused output name. No matches produces a header-only CSV, an empty JSONL file or an empty JSON array. Checkpoints are optional and should be private. Use `lev filter --help` for syntax.
