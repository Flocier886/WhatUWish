# Data Model: Skill Runtime Upgrade

## SkillSource

Represents a configured origin for skill packages.

**Fields**:

- `sourceId`: Stable source identifier.
- `sourceType`: `internal`, `community-import`, `fixture`, `curated-local`.
- `rootPath`: Source root location when filesystem-backed.
- `enabled`: Whether this source participates in discovery.
- `priority`: Resolution order when duplicate names exist.
- `trustLevel`: `trusted`, `review-required`, `untrusted`.
- `lastScannedAt`: Last refresh timestamp.
- `loadStatus`: `not_scanned`, `loaded`, `partial`, `failed`.

**Relationships**:

- Has many `SkillPackage`.
- Produces many `CompatibilityReport`.

**Validation Rules**:

- Enabled source must have a resolvable root or importer.
- `sourceId` must be unique.
- Untrusted source packages cannot become executable without compatibility approval.

## SkillPackage

Represents the raw bundle supplied by project or community.

**Fields**:

- `packageId`: Unique normalized package id.
- `sourceId`: Owning `SkillSource`.
- `packageName`: Directory or declared package name.
- `packageVersion`: Declared version, defaulted only after compatibility check.
- `basePath`: Canonical package root.
- `instructionFile`: Main instruction document, usually `SKILL.md`.
- `metadataFiles`: Recognized metadata files such as `skill.yaml` or `scripts.yaml`.
- `referencePaths`: Relative references directory or files.
- `assetPaths`: Relative asset paths.
- `rawFormat`: `native`, `community-skill-md`, `scripts-yaml`, `mixed`, `unknown`.
- `loadState`: `discovered`, `parsed`, `compatible`, `adaptable`, `rejected`.

**Relationships**:

- Belongs to one `SkillSource`.
- Normalizes into one `SkillDefinition` when compatible.
- Has one latest `CompatibilityReport`.

**Validation Rules**:

- `basePath` must stay under an approved source root.
- Main instruction file must be readable.
- Package cannot be executable when metadata is missing required identity or action fields.

## SkillDefinition

Normalized, validated capability exposed to agents and operators.

**Fields**:

- `skillId`: Stable unique id.
- `name`: Programmatic name used by tools and agents.
- `title`: Human-readable title.
- `description`: Concise purpose.
- `scenario`: When to use this skill.
- `version`: Skill version used in facts and replay.
- `owner`: Optional owner or source label.
- `sourceId`: Origin source.
- `basePath`: Canonical skill package root.
- `instructionSummary`: Short summary for discovery.
- `contentRef`: Pointer to full instruction content.
- `promptTemplates`: Named template refs or content.
- `inputSchema`: Declared input shape.
- `outputSchema`: Declared output shape.
- `toolRequirements`: Allowed atomic tools.
- `actions`: Declared `SkillAction` list.
- `references`: `SkillReference` list.
- `assets`: `SkillAsset` list.
- `tags`: Classification tags.
- `constraints`: Runtime and usage constraints.
- `enabled`: Whether agents may use it.
- `compatibilityStatus`: Copied from latest compatibility report.

**Relationships**:

- Derived from one `SkillPackage`.
- Has many `SkillAction`.
- Has many `SkillExecution`.

**Validation Rules**:

- `name` and `skillId` must be unique among enabled definitions.
- `inputSchema` and `outputSchema` must be valid structured objects.
- Tool requirements and actions must reference enabled capabilities only.
- Full content is not injected by default; discovery uses summary fields.

## SkillAction

Declared executable operation within a skill.

**Fields**:

- `actionName`: Unique action name inside skill.
- `actionType`: `script`, `tool-orchestration`, `read-reference`, `artifact-generation`.
- `description`: What the action does.
- `runtime`: Runtime category for script actions, such as `python`, `node`, `powershell`, `shell`.
- `relativePath`: Script or action resource path.
- `inputSchema`: Action argument contract.
- `outputSchema`: Expected structured output.
- `timeoutSeconds`: Action-specific timeout.
- `artifactPolicy`: `none`, `optional`, `required`, `multiple`.
- `dependencyHints`: Human-readable missing dependency guidance.
- `enabled`: Whether this action can execute.
- `riskLevel`: `low`, `medium`, `high`, `blocked`.

**Relationships**:

- Belongs to one `SkillDefinition`.
- Produces one `ScriptActionResult` when action type is `script`.

**Validation Rules**:

- Script action path must be inside skill package root.
- Action cannot execute if disabled, blocked, unknown, missing runtime, or missing path.
- Runtime category must be allowlisted by policy.
- Arguments must match `inputSchema` before execution.

## RuntimePolicy

Approved execution boundaries for skill and action execution.

**Fields**:

- `policyId`: Stable policy id.
- `scope`: `source`, `skill`, `action`, `agent-entry`.
- `enabled`: Whether this scope is active.
- `allowedRuntimes`: Runtime categories allowed for script actions.
- `allowedTools`: Tool allowlist for skill execution.
- `pathBoundary`: Canonical allowed root.
- `defaultTimeoutSeconds`: Default execution timeout.
- `maxTimeoutSeconds`: Hard timeout cap.
- `maxReadChars`: Max instruction/reference read size.
- `maxListEntries`: Skill list cap.
- `maxExecutionSteps`: Skill internal planning cap.
- `allowNetwork`: Whether action may require network.
- `allowGeneratedArtifacts`: Whether action may emit artifacts.

**Relationships**:

- Applied to `SkillSource`, `SkillDefinition`, `SkillAction`, and agent entrypoints.

**Validation Rules**:

- Action policy cannot expand beyond source or global policy.
- Missing policy resolves to safe defaults: disabled or least privilege.

## SkillExecution

Single run of a skill for a task.

**Fields**:

- `skillExecutionId`: Unique execution id.
- `skillId`: Skill id at execution time.
- `skillName`: Skill name at execution time.
- `skillVersion`: Skill version at execution time.
- `sourceId`: Skill source at execution time.
- `sessionId`: Parent session.
- `runId`: Parent run.
- `requestId`: Request id.
- `traceId`: Trace id.
- `parentToolCallId`: Tool call that invoked the skill.
- `selectedActionName`: Optional selected action.
- `inputSummary`: Redacted input summary.
- `input`: Structured input retained according to logging policy.
- `state`: `created`, `running`, `action_running`, `completed`, `partial_success`, `failed`, `timeout`, `blocked`.
- `usedTools`: Downstream atomic tools.
- `usedActions`: Downstream skill actions.
- `intermediateResults`: Bounded summaries of intermediate results.
- `generatedArtifacts`: `ArtifactReference` list.
- `startedAt`: Start timestamp.
- `finishedAt`: End timestamp.
- `durationMs`: Duration.

**Relationships**:

- Belongs to one `SkillDefinition`.
- Produces one `SkillResult`.
- Emits many `SkillFactProjection`.

**State Transitions**:

- `created -> running`
- `running -> action_running`
- `action_running -> running`
- `running -> completed`
- `running -> partial_success`
- `running -> failed`
- `running -> timeout`
- `running -> blocked`

**Validation Rules**:

- Every execution must have `skillExecutionId`, skill identity and status.
- Execution cannot complete without a `SkillResult`.
- Execution facts must include skill version for replay.

## ScriptActionResult

Normalized result returned by a script action.

**Fields**:

- `skillExecutionId`: Parent execution id.
- `skillName`: Parent skill name.
- `actionName`: Action name.
- `runtime`: Runtime category used.
- `success`: Boolean success flag.
- `status`: `success`, `failed`, `timeout`, `blocked`, `partial_success`.
- `exitCode`: Script exit code where applicable.
- `stdout`: Bounded stdout.
- `stderr`: Bounded stderr.
- `summary`: Operator and agent-readable summary.
- `structuredOutput`: Parsed structured output when available.
- `artifactRefs`: Generated artifacts.
- `recoveryHint`: Next step recommendation for agent.
- `errorCode`: Stable error code on failure.
- `errorMessage`: Human-readable error message.

**Relationships**:

- Belongs to one `SkillExecution`.
- Feeds into one `SkillResult`.

**Validation Rules**:

- Failure still returns typed output.
- Large stdout/stderr must be bounded and may point to artifacts for full content.
- Artifact refs must be validated before exposing to agent.

## SkillResult

Final normalized output of skill execution.

**Fields**:

- `skillExecutionId`: Execution id.
- `skillName`: Skill name.
- `skillVersion`: Skill version.
- `success`: Boolean success flag.
- `status`: `success`, `partial_success`, `failed`, `timeout`, `blocked`.
- `finalAnswer`: User-facing answer.
- `summary`: Concise execution summary.
- `llmObservation`: Recovery-friendly observation for next LLM step.
- `structuredOutput`: Machine-readable result.
- `ledgerFacts`: `SkillFactProjection` list.
- `artifactRefs`: `ArtifactReference` list.
- `usedTools`: Atomic tools used.
- `usedActions`: Skill actions used.
- `recoveryHint`: Optional recovery guidance.
- `errorCode`: Stable error code.
- `errorMessage`: Human-readable error.

**Relationships**:

- Produced by one `SkillExecution`.
- Consumed by tool result, ledger, memory and replay.

**Validation Rules**:

- Always present, including failures.
- `llmObservation` must be derived from explicit fields.
- `ledgerFacts` must be sufficient for replay and memory source attribution.

## ArtifactReference

Durable pointer to generated or consumed artifacts.

**Fields**:

- `artifactRef`: Stable artifact reference string.
- `artifactName`: Display name.
- `artifactType`: `markdown`, `json`, `html`, `image`, `text`, `binary`, `other`.
- `role`: `final`, `supporting`, `intermediate`, `log`.
- `producer`: `skill`, `script-action`, `atomic-tool`.
- `skillExecutionId`: Optional skill execution source.
- `actionName`: Optional action source.
- `summary`: Short description.

**Validation Rules**:

- Final artifacts must be included in `SkillResult.artifactRefs`.
- Intermediate artifacts may be hidden from user-facing answer but retained for replay.

## CompatibilityReport

Outcome of checking a community skill package.

**Fields**:

- `reportId`: Unique report id.
- `packageId`: Checked package.
- `sourceId`: Package source.
- `status`: `compatible`, `adaptable`, `rejected`.
- `checkedAt`: Timestamp.
- `recognizedFormat`: Detected package format.
- `normalizedSkillName`: Proposed skill name.
- `missingRequiredFields`: Missing mandatory metadata.
- `unsupportedActions`: Actions not supported by policy/runtime.
- `dependencyGaps`: Missing runtime, package, credential or data.
- `securityFindings`: Path, permission or risk findings.
- `adaptationHints`: Steps to make package usable.
- `actionSummaries`: Actions discovered.
- `referenceSummaries`: References discovered.

**Validation Rules**:

- Every community package must have a report before becoming enabled.
- `rejected` packages cannot be exposed to agents as executable.
- `adaptable` packages can be listed to operators but not executed until adapted.

## SkillFactProjection

Structured facts emitted for ledger, memory, replay and debugging.

**Fields**:

- `factType`: `skill_registered`, `skill_load_failed`, `skill_execution_started`, `skill_action_started`, `skill_action_finished`, `skill_execution_finished`, `skill_execution_failed`, `skill_artifact_generated`, `skill_compatibility_checked`.
- `skillExecutionId`: Execution id where applicable.
- `skillId`: Skill id.
- `skillName`: Skill name.
- `skillVersion`: Skill version.
- `sourceId`: Skill source.
- `parentRunId`: Parent run.
- `parentToolCallId`: Parent tool call.
- `actionName`: Action name where applicable.
- `status`: Fact status.
- `summary`: Bounded fact summary.
- `artifactRefs`: Related artifacts.
- `usedTools`: Tool names.
- `usedActions`: Action names.
- `errorCode`: Failure code.
- `timestamp`: Fact timestamp.

**Validation Rules**:

- Facts must avoid raw secrets and oversized outputs.
- Memory extractor consumes facts, not private skill state.
- Replay can identify skill version and action sequence.
