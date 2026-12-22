# Repeated judgments with `batch_consensus`

```json
{"question":"Is there a firm deadline?","items":["Probably Friday."],"choices":["yes","no"],"votes":3}
```

Each input gets a `results` entry such as `{"label":"no","agreement":0.6666666666666666,"votes":3}`. The most frequent label wins. A tied first place produces `null`. Agreement is the largest vote count divided by votes. Repeated calls to the same model can share biases, so agreement is not a calibrated confidence score.

Votes default to 3. Use 2–9 votes, at most 5,000 texts and 10,000 judgments total. Every vote uses a separate model turn for its batch and bypasses result caching. Expect usage to scale with votes. Progress counts individual judgments.

All votes share the worker pool and one call budget. Lev checks the maximum encoded result size before starting the first vote. Split large requests with long labels if the potential reply exceeds 2 MiB.
