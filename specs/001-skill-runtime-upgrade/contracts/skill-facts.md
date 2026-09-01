# Contract: Skill Facts

## Purpose

Defines structured facts emitted by skill runtime for ledger, memory, replay and debugging.

## Common Fields

Every skill fact should include:

```json
{
  "factType": "skill_execution_finished",
  "skillExecutionId": "uuid",
  "skillId": "workspace-readme-summarizer",
  "skillName": "workspace-readme-summarizer",
  "skillVersion": "1.0.0",
  "sourceId": "runtime/skills",
  "parentRunId": "run-id",
  "parentToolCallId": "tool-call-id",
  "status": "success",
  "summary": "bounded summary",
  "timestamp": "2026-07-14T00:00:00Z"
}
```

## Fact Types

### `skill_registered`

Emitted when a skill becomes available.

```json
{
  "factType": "skill_registered",
  "skillId": "workspace-readme-summarizer",
  "skillName": "workspace-readme-summarizer",
  "skillVersion": "1.0.0",
  "sourceId": "runtime/skills",
  "status": "enabled",
  "summary": "Skill loaded and enabled."
}
```

### `skill_load_failed`

Emitted when a package fails validation or parsing.

```json
{
  "factType": "skill_load_failed",
  "skillName": "broken-skill",
  "sourceId": "runtime/skills",
  "status": "failed",
  "errorCode": "skill_missing_instruction",
  "summary": "Missing SKILL.md."
}
```

### `skill_execution_started`

```json
{
  "factType": "skill_execution_started",
  "skillExecutionId": "uuid",
  "skillName": "workspace-readme-summarizer",
  "skillVersion": "1.0.0",
  "parentRunId": "run-id",
  "parentToolCallId": "tool-call-id",
  "status": "running",
  "summary": "Skill execution started."
}
```

### `skill_action_started`

```json
{
  "factType": "skill_action_started",
  "skillExecutionId": "uuid",
  "skillName": "huchenfeng-perspective",
  "skillVersion": "1.0.0",
  "actionName": "search",
  "status": "running",
  "summary": "Script action search started."
}
```

### `skill_action_finished`

```json
{
  "factType": "skill_action_finished",
  "skillExecutionId": "uuid",
  "skillName": "huchenfeng-perspective",
  "skillVersion": "1.0.0",
  "actionName": "search",
  "status": "success",
  "artifactRefs": ["artifact://search-results"],
  "summary": "Script action search returned 5 matches."
}
```

### `skill_execution_finished`

```json
{
  "factType": "skill_execution_finished",
  "skillExecutionId": "uuid",
  "skillName": "workspace-readme-summarizer",
  "skillVersion": "1.0.0",
  "status": "success",
  "usedTools": ["file_read", "artifact_save"],
  "usedActions": ["summarize"],
  "artifactRefs": ["artifact://readme-summary"],
  "summary": "Skill completed successfully."
}
```

### `skill_execution_failed`

```json
{
  "factType": "skill_execution_failed",
  "skillExecutionId": "uuid",
  "skillName": "workspace-readme-summarizer",
  "skillVersion": "1.0.0",
  "status": "failed",
  "errorCode": "skill_invalid_arguments",
  "summary": "readme_path is required."
}
```

### `skill_artifact_generated`

```json
{
  "factType": "skill_artifact_generated",
  "skillExecutionId": "uuid",
  "skillName": "workspace-readme-summarizer",
  "skillVersion": "1.0.0",
  "artifactRefs": ["artifact://readme-summary"],
  "summary": "Final markdown summary artifact generated."
}
```

### `skill_compatibility_checked`

```json
{
  "factType": "skill_compatibility_checked",
  "skillName": "chart-visualization",
  "sourceId": "community-local",
  "status": "compatible",
  "summary": "Package is compatible and contains one script action."
}
```

## Memory Extraction Rules

- Memory extractor consumes `skill_execution_finished`, `skill_artifact_generated`, and selected `skill_action_finished` facts.
- Failed execution facts may enter debugging memory only when useful for recovery patterns.
- Memory records must preserve `skillName`, `skillVersion`, and `skillExecutionId`.
- Raw stdout/stderr should not enter memory directly unless summarized and marked as source output.

## Replay Rules

- Replay must be able to reconstruct skill identity, version, action sequence, used tools and artifact refs.
- Replay should not require re-running scripts.
- When a skill version no longer exists, replay still displays historical version metadata from facts.
