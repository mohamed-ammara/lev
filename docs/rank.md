# Rank a collection with `batch_rank`

```json
{"question":"How well does this fit a quiet mystery night?","items":["A missing letter.","A car chase."],"top_k":1}
```

Returns `ranking` with zero-based `index` and numeric `score` fields, highest first. Lev scores all 1–10,000 texts independently on a 1–100 scale, then sorts locally. Ties retain input order. Omit `top_k` for the full ranking. A smaller result still evaluates every input. Include concrete anchors in the question to improve consistency across batches. Scores reflect model judgment and are not probabilities.
