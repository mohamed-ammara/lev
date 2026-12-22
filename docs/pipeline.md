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

Model results are checkpointed by ordered text and task when configured. Rerun after interruption to rebuild output from the beginning while reusing matching judgments. Use private checkpoints and an output directory on a filesystem with hard links. No commands or arbitrary code run from the workflow.

With `max_tokens`, Lev runs one batch at a time and shares the threshold across the entire attempt. A final turn can overshoot. Lev stops before dispatching another batch after reaching the threshold or losing usage data. Fully cached batches and checkpoints use zero model turns. A partially cached batch counts only the live turn.

Ranking stores candidate records in a private temporary file beside the output. Only scores, input indices and file offsets survive between chunks in memory. Allow disk space for the scored records and final output, including evaluation fields. Lev removes temporary files on normal exit and handled errors. After a forced process exit, check the output directory for leftover private files.
