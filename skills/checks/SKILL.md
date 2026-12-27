---
name: checks
description: Request focused checks only when needed during implementation
---
Request focused checks only when needed during implementation. The runner performs all final checks. Implement required tests and documentation. Verify changed behavior and affected contracts locally. A separate reviewer owns full diff review and code-review-and-quality. Do not load that skill or start a review pass. After editing, before each further lookup identify a specific unresolved requirement, failure or risk it can resolve. If none remains, return a short summary immediately. Report blockers honestly. Never weaken or bypass tests.

Create text files with write or patch as available. For text or binary files use qfiles_delete({path}) to delete and qfiles_move({path,destination}) to rename or move. Use worktree-relative paths. Never replace deletion with empty content.
