# Security

Report suspected vulnerabilities privately to the repository maintainers. Use GitHub private vulnerability reporting if enabled. Avoid publishing exploit details or sensitive material in public issues. Include the Lev, Node and Codex versions, operating system, impact and a synthetic reproduction.

Lev runs locally and forwards classification inputs to Codex. Use a trusted CLI installation, profile and MCP client. A client that can invoke Lev can consume your Codex usage. Do not expose the stdio process to untrusted clients. Account selection follows the environment and local preferences. Restart after switching the login inside a profile.

The server requests read-only ephemeral threads and disables tools, hooks and notifications from Codex. Treat model labels as untrusted predictions. Never rely on classification alone for authorization or destructive actions. Remove tokens, home directories, prompts, inputs and private model responses before sharing logs.
