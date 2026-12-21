# Semantic search

Run `lev search ./src "payment retry" --candidates 100 --top 10 --dry-run` to inspect the shortlisted excerpts locally. Remove --dry-run to send the query, relative paths and shortlisted text to Codex for relevance scoring. Search only trusted directories whose contents can be shared. Filename exclusions are heuristic. Git ignore rules are not consulted.

Search visits common source, Markdown and text files up to 1 MiB. It skips symlinks, dot directories, several dependency directories and likely credential filenames. Each 24-line block contributes its first 2,200 UTF-16 units. The lexical shortlist favors distinct matching query terms. Up to 500 candidates can be reranked. Zero scores are dropped. Results include a one-based block start, excerpt, file and score. Broad searches can miss relevant blocks outside the shortlist.
