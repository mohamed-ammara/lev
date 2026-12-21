# Background jobs

Submit a pipeline with `lev jobs submit flow.json`. Read the ID from stdout. Use `lev jobs list` or `lev jobs status ID` and request `lev jobs pause ID`, `lev jobs resume ID` or `lev jobs cancel ID`. Check status for confirmation. Pause and cancellation take effect between model batches. An in-flight batch may still consume usage. Paused jobs retain a local process. Resume can relaunch a job whose process exited unexpectedly, replaying input with saved checkpoints.

A private directory under ~/.lev/jobs holds each resolved workflow, control, summary and default checkpoints. Treat it as sensitive. Keep source files and profile unchanged while work is pending. A fresh process reports counters for its own attempt. Each job runs independently with its own worker limit. Budget accordingly. The operating system or host can stop detached children. Jobs do not automatically restart at boot. Remove finished job directories yourself when no longer needed.
