# Semantic search

Run `lev search ./src "payment retry" --candidates 100 --top 10 --dry-run` to inspect the shortlisted excerpts locally. Remove --dry-run to send the query, relative paths and shortlisted text to Codex for relevance scoring. Search only trusted directories whose contents can be shared. Filename exclusions are heuristic. Git ignore rules are not consulted.

Search visits common source, Markdown and text files up to 1 MiB. It skips symlinks, dot directories, several dependency directories and likely credential filenames. Each 24-line block contributes its first 2,200 UTF-16 units. The lexical shortlist favors distinct matching query terms. Up to 500 candidates can be reranked. Zero scores are dropped. Dry runs return a `candidates` array. Live searches return a `matches` array with a one-based block start, excerpt, file and score for each result. Empty searches keep the same keys. Broad searches can miss relevant blocks outside the shortlist.

Lev checks the name of the selected root and each entry below it. Dot-prefixed names and names resembling credentials are skipped even when selected directly. The shortlist uses up to 32 distinct letter or number sequences of at least three characters. With no such term, the entire trimmed query is matched as a case-insensitive substring. Blocks with no hits can still fill unused slots. Always inspect the dry run before sharing files.

The MCP tool `semantic_search` accepts `{"query":"payment retry","items":["first passage","second passage"],"top_k":10}`. All supplied passages are scored, up to 10,000. The `matches` array contains zero-based indices and relevance scores, excluding zeros. The default limit is 10 and the maximum is 500. File search and line numbering are CLI features.
