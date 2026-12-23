# Prompt optimization

Lev checks the encoded sizes of all three splits with the original question before generation. It checks each new prompt against validation and test texts locally before evaluation starts. Size errors include the split and zero-based example index. All passes bypass the local cache and share one call budget.

Pass `batch_optimize` a question, explicit choices and three disjoint arrays named train, validation and test. Each contains 2–500 objects like `{"text":"By Friday","expected":"yes"}`. Shuffle and balance the splits beforehand. Normalized duplicate texts are rejected.

Luna proposes two variants from the first 12 training excerpts. Lev compares the original and unique variants on validation accuracy, preferring the original on a tie. Only the selected prompt is evaluated on the test set. Gold labels for evaluation stay local. The ordered trials include accuracy, elapsed milliseconds and reported tokens per evaluation, excluding generation. Missing token counts are null. Verify the chosen prompt before saving it. Up to four full evaluation passes plus generation consume usage.

To investigate recurring errors before optimizing, run the [confusion report](../benchmarks/README.md#finding-commonly-confused-labels) on development examples. If the same pair of labels keeps appearing, check whether the question explains which label to choose when both seem plausible. Keep your test examples separate until the wording is final.
