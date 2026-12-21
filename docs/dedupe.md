# Find semantic duplicates with `batch_dedupe`

```json
{"items":["Crash on login","App exits during sign-in","Payment declined"],"question":"Are these reports about the same failure?"}
```

An example `groups` result is `[[0,1],[2]]`. Groups include singletons. Each zero-based input index occurs once. The first index can serve as a representative. Lev preserves every input and never deletes data.

The optional question defaults to equivalence of meaning including material details. Every pair is judged once. Each item joins the first group where all members match it. Input order can affect ambiguous groups. Review groups before using them.

Use 2–100 short texts. A call with 100 texts makes 4,950 comparisons. Combined pair text is limited to 8 MiB, and each encoded pair to 32,768 UTF-16 units. Progress counts comparisons.
