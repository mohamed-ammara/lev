# Category discovery

Call `batch_discover` with `{"items":["Delayed shipping","Late package","Card declined"],"max_categories":4}`. The optional question guides theme discovery. Results group zero-based indices by theme, including Other when needed. Generate 2–12 topic slots, default 6, and classify up to 10,000 texts per call.

Lev samples up to 32 evenly spaced 150-unit excerpts, asks Luna to consolidate themes, folds case and whitespace duplicates and then classifies all original texts. Rare topics can be missed. Save discovered names as fixed choices for comparable future runs. Discovery and assignment both use model turns.

The optional `max_categories` sets the number of generated slots. The fallback `Other` can add one category. Empty groups are omitted. Lev checks each text against the assignment question before generation and checks again with the generated choices. Both passes bypass the local cache and share one call budget.
