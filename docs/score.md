# Score texts with `batch_score`

Score 1 to 10,000 texts against a shared rubric. Give the inclusive endpoints of an ascending scale with 2 to 100 integer values between -1,000,000 and 1,000,000.

```json
{"question":"How specific is the premise? 1 is vague, 5 has a concrete conflict.","scale":[1,5],"items":["A journey.","Two rivals must share the last lifeboat."]}
```

An example structured response is `{"scores":[1,5]}`. The text response is `[1,5]`. Scores follow input order and reflect model judgments. They are not calibrated probabilities.
