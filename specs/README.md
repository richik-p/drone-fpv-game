# Sticktime FPV — specs

This project is built spec-first. Three documents, read in this order:

| Document | What it answers | Changes when |
| --- | --- | --- |
| [requirements.md](requirements.md) | What the game must do, and how we know it does | Scope changes |
| [design.md](design.md) | How it is built, and why each decision was made | Architecture changes |
| [tasks.md](tasks.md) | What is done, in progress and next | Every work session |

Background research that the requirements and design cite lives in
[`../reports/`](../reports/) (final report) and [`../research_notes/`](../research_notes/) (raw notes).

## How to track progress

- `tasks.md` is the single source of truth. Each task has an ID (`T-12`), the
  requirement it serves (`R-3`), and a status box.
- Status legend: `[x]` done and verified · `[~]` in progress · `[ ]` not started · `[-]` dropped (with reason).
- A task is only ticked once its "done when" check has actually been run.
- Every milestone ends with a commit whose message names the task IDs it closes.

## Rules for changing the spec

1. A behaviour change starts as an edit to `requirements.md`, not as code.
2. A design decision that reverses an earlier one adds a new row to the
   decision log in `design.md` rather than deleting the old row.
3. Numbers in the physics model must cite a source or be marked `(estimate)`.
