# Changelog

## Unreleased

- Preserve the complete planning response, pass it to the developer, and show it in the task report.

- Store new worktrees next to the installed Agent Queue in the ignored worktrees directory by default, with an optional custom path per run.

- Redesigned the desktop queue editor with persistent settings, compact task prompts and separate run history.
- Autosave settings and task edits, report save failures, and import existing queue JSON settings.
- Validate before launching, display missing dependencies inline and keep the editor visible when checks are missing.

- Import multiple Markdown task files with existing depends: headers, preserving their prompts and task IDs.
- Configure the OpenCode executable or Windows launcher, provider configuration and data directory per run.

- Added local drafts, queue selection, chained runs and per-task reports in a Russian desktop UI.
- Added a CLI, resumable JSON state, isolated Git worktrees and opt-in queue branch pushes.
- Added OpenCode development sessions, controlled checks, targeted fixes and independent review.
- Added ordered task scheduling, dependency validation, deferral and retry.
