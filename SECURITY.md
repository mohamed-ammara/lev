# Security

Report suspected vulnerabilities privately to the repository maintainers. Use GitHub private vulnerability reporting if enabled. Avoid publishing exploit details or sensitive material in public issues. Include the Lev, Node and Codex versions, operating system, impact and a synthetic reproduction.

Lev runs locally and forwards classification inputs to Codex. Use a trusted CLI installation, profile and MCP client. A client that can invoke Lev can consume your Codex usage. Do not expose the stdio process to untrusted clients. Account selection follows the environment and local preferences. Restart after switching the login inside a profile.

Lev requests ephemeral, read-only threads with tools, hooks and notifications disabled. It checks the reported provider and sandbox before sending input. Enforcement depends on the installed Codex version and its handling of the selected profile. Codex subprocesses inherit much of the local environment. Use a trusted installation and keep unrelated secrets out of that environment.

Records in a worker batch share model context. Send mutually untrusted records in separate calls. Treat model labels as untrusted predictions. Never rely on classification alone for authorization or destructive actions. Remove tokens, home directories, prompts, inputs and private model responses before sharing logs.
