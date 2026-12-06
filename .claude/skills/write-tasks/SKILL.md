---
name: write-tasks
description: Author an ordered, project-local implementation tasklist for Chartlang Lab.
argument-hint: tasks/<feature> <goal>
---

# Write tasks for Chartlang Lab

Read the Lab README, existing tasklists and reusable implementations first. If only a project is named, derive a kebab-case feature slug from the goal. Ask only if a missing decision prevents choosing a sensible boundary. Do not execute the tasks.

1. Write under `tasks/<feature>/`. Add or update `tasks/README.md` if it is an inventory. Keep workflow skills in the repository root.
2. The tasklist README states the user-facing result, current and target states, decisions, exclusions, prerequisites (`## Preflight Gate` with `None` or concrete read-only probes), reuse/source links, dependency order and a table linking the numbered tasks. Cross-project prerequisites need a probe for the actual deliverable, not just a filename token.
3. Number files `1-…`, `2-…` in executable order; no `X-` on new tasks. Each file has Status, Goal, Prerequisites, Current/Desired Behavior, Requirements, Files and Acceptance Criteria. Keep tasks small enough for one focused implementer. Co-locate tests with implementation, not in a generic final test task.
4. Name an observable end-to-end moment: input, expected result and evidence a reader can verify. Include real source/period/unit for finance cases. Separate local fixtures, verified live behavior, and editorial material. Cover the relevant failure and boundary states, auth, limits and secret hygiene. Use checked-in fake fixtures by default; live/billable runs need explicit approval. Avoid monorepo-only dependencies and unrelated scaffolding.
5. Verify the paths, anchors, numbering and dependency chain before reporting. Link the tasklist and explain what will not be built.

Arguments: $ARGUMENTS
