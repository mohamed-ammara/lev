# Versioned judgment templates

Save `{"column":"overview","question":"Is it unusual?","choices":["keep","drop"]}` as task.json. Run `lev template create movie task.json` and repeat to create immutable revisions under ~/.lev/templates. Names use lowercase ASCII letters, digits, underscores and hyphens, starting with a letter. Omit choices for yes/no. Keep private prompts out of shared templates.

Use `lev template list`, `lev template show movie@1` or `lev template run movie@1 movies.csv labels.csv`. Omit the version for latest. Share the JSON definition or redirect show to a file for a portable copy. Use the file judge's matching formats and fresh output names.
