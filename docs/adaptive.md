# Adaptive classification

All passes bypass the result cache and share the same budget. Lev checks the largest potential reply, including escalation details, before starting a worker. Split large batches if your labels are long.

`batch_adaptive` accepts `{"question":"Is a refund requested?","items":["Refund please.","Maybe cancel."]}` and optional choices. Up to 3,000 texts and 99 custom labels. The reserved label `__review__` asks for two further uncached passes with different instructions. A disagreement yields null. Each ordered result contains label, escalated and judgments. This uses one to three judgments per record. Self-reported uncertainty can miss errors and all three judgments come from Luna. Use a specific rubric. No extra model is required.
