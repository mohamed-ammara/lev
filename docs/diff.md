# Compare versions with semantic_diff

Pass `before` and `after` arrays of up to 2,000 `{"id":"policy-1","text":"Returns within 30 days"}` objects each. IDs must be unique in each version. The `changes` list uses original order followed by new IDs. Added, removed and unchanged rows are detected locally. Luna only judges edited pairs as `meaning_changed` or `reworded`. Each serialized pair must fit the ordinary text limit. IDs with different names are treated as distinct. Review important judgments against the originals.
