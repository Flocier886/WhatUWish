---
name: master-style-fixture
description: A lightweight master-style skill fixture for validating manifest reading, reference search, and registered script execution.
---

# Master Style Fixture

Use this skill when validating the master-style skill runtime.

## Workflow

1. Read this `SKILL.md` with `skill_tool`.
2. Inspect `references/guide.md` with skill-scoped file tools.
3. Run the registered `summarize` script with `skill_script_runner_tool`.

## Scripts

- `summarize`: reads structured arguments from stdin and returns a JSON summary.
