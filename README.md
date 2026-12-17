# Agent Queue

Agent Queue schedules development tasks with dependencies. This first milestone contains the in-memory scheduler only. It does not yet run agents, change Git branches or save work.

## Run the tests

Use Node.js 24 or newer on Windows or Linux. Run `npm test` from the repository root. No dependency installation is needed.

## How skipping works

Suppose a dashboard needs an API change and a search task is independent. If the API task fails or you skip it, search can start. The dashboard waits until you retry and complete the API task.

The scheduler selects the first eligible task in the original order. Only one task can run at once. If unfinished tasks remain but none can start, the run needs attention.
