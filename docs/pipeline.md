# File pipelines

Run `lev pipeline flow.json`. Paths resolve relative to that JSON file. Use this example with a new output filename.

```json
{"source":"movies.csv","column":"overview","checkpoint":"private-progress","output":"picks.jsonl","max_tokens":50000,"steps":[
  {"filter":{"condition":"Unusual premise?"}},
  {"dedupe":{"condition":"Do both texts describe the same film?"}},
  {"evaluate":{"criteria":["Is it original?","Is it obscure?"]}},
  {"rank":{"condition":"How good a mystery is it?","top_k":50}}
]}
```

Use up to 12 stages. Filter and evaluate use yes/no. Semantic dedupe compares each new text against previous representatives, keeps the first and supports up to 100 representatives. Pair text must fit one judgment. Place rank last for global top K (1–10,000); ties preserve order. Rank scores the source text independently. Output records carry original index, row, evaluation and optional score. CSV and JSONL stream in chunks. JSON arrays have the file judge size cap.

Model results are checkpointed by ordered text and task when configured. Rerun after interruption to rebuild output from the beginning while reusing matching judgments. The optional token threshold stops before another chunk or stage after reported usage reaches it or telemetry is missing. A whole chunk can overshoot. Use private checkpoints and a filesystem with hard links. No commands or arbitrary code run from the workflow.
