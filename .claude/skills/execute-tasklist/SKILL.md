---
name: execute-tasklist
description: Implement a named Examples tasklist in order and mark only verified tasks complete.
argument-hint: tasks/<feature> [task N]
---

# Execute a Chartlang Lab tasklist

1. Resolve the tasklist from the Lab repository root. Read its README, project instructions, local package scripts, git status and requested task(s). Preserve unrelated working-tree changes. If on the default branch and edits are needed, use a feature branch; do not commit, push or release without explicit instruction.
2. Evaluate the named preflight gates only if the commands are read-only and within scope. Stop on a missing prerequisite. Plan in ascending number order. For `task N`, do not implement its prerequisites without permission; report which one is missing. A predecessor only counts when its actual deliverable exists and its acceptance evidence matches the tree.
3. Implement a focused task at a time. Use the existing project architecture rather than importing a neighboring checkout. Keep tests co-located and fixtures default. Never provision infrastructure, install ambient extensions, print secrets, initiate billable/live smoke or record/private-upload without separate authorization. Evidence missing because of those limits remains `BLOCKED`, not a pass. Do not book future tasks as completed.
4. Verify the touched behavior with the relevant project tests and acceptance commands allowed by the active repo and user instructions. Review the scoped diff, then record commands and their actual results under `## Findings`. When all requirements pass, set Status to DONE and rename that individual file to `X-<number>-…` without staging unrelated work. Update its README link; retain the directory name so the project index stays stable. Leave failed or blocked tasks unprefixed and stop before their dependents.
5. Report shipped changes, evidence, and the next open task. Never claim a fixture or partial setup proves a live run; run nothing outbound merely to complete the checklist.

Arguments: $ARGUMENTS
