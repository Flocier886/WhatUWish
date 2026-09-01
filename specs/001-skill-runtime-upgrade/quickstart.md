# Quickstart: Skill Runtime Upgrade Validation

## Prerequisites

- Java 21 available for the main project.
- Maven available from repository root.
- Python tool service dependencies installed for local tool tests.
- Skill runtime enabled in test configuration.
- No external network or community registry is required for the baseline validation; community packages use local fixtures.

## Validation Scope

This guide validates the feature end-to-end at planning level:

- Native skill package discovery and validation.
- Community-style skill compatibility checks.
- Script action execution contract.
- Agent-facing `skill_tool` and `skill_execute_tool` behavior.
- Skill result facts, artifact refs and recovery observations.
- Skill runtime disabled fallback behavior.

## Scenario 1: Discover Native Skills

1. Ensure `runtime/skills/workspace-readme-summarizer/` contains `SKILL.md` and `skill.yaml`.
2. Start or run tests with skill runtime enabled.
3. Call `skill_tool` with an empty request.

Expected outcome:

- Response lists `workspace-readme-summarizer`.
- Response includes title, description, scenario, tags, constraints and action summaries.
- Response does not include full `SKILL.md` content unless explicitly requested.

Related contracts:

- [skill-package.md](./contracts/skill-package.md)
- [skill-tools.md](./contracts/skill-tools.md)

## Scenario 2: Inspect a Skill Without Context Pollution

1. Call `skill_tool` with:

```json
{
  "skill_name": "workspace-readme-summarizer",
  "include_content": false,
  "include_actions": true
}
```

Expected outcome:

- Response contains normalized metadata and action summaries.
- Full instructions and prompt templates are omitted.
- `llmObservation` is concise and tells the agent it can decide whether to execute the skill.

## Scenario 3: Execute a Tool-Orchestration Skill

1. Call `skill_execute_tool` with:

```json
{
  "skill_name": "workspace-readme-summarizer",
  "arguments": {
    "task": "读取 README 并生成摘要",
    "readme_path": "README.md",
    "artifact_name": "readme-summary"
  },
  "execution_mode": "auto"
}
```

Expected outcome:

- `SkillResult.success=true`.
- `structuredOutput` includes `skillExecutionId`, `skillName`, `skillVersion`, `usedTools`, `artifactRefs`, and `finalAnswer`.
- `ledgerFacts` includes `skill_execution_finished`.
- If an artifact is generated, it is marked as produced by the skill execution.

## Scenario 4: Execute a Script Action Skill

1. Add a local community-style scriptable fixture under `runtime/skills/`.
2. The fixture declares a script action such as:

```yaml
scripts:
  summarize:
    path: scripts/summarize.py
    runtime: python
    description: 汇总输入材料并生成 markdown 摘要
```

3. Call `skill_execute_tool` with `action_name=summarize`.

Expected outcome:

- Runtime resolves the script path from the registered action, not from user input.
- Invalid arguments are rejected before execution.
- Successful action returns a normalized `ScriptActionResult`.
- Skill execution wraps the action output into `SkillResult`.
- `ledgerFacts` contains action start/finish and skill finish facts.

Related contracts:

- [script-action.md](./contracts/script-action.md)
- [skill-facts.md](./contracts/skill-facts.md)

## Scenario 5: Community Compatibility Report

1. Prepare 10 local community-style fixture packages:
   - native compatible package
   - package with `scripts.yaml`
   - package with references
   - package with assets
   - package missing `scenario`
   - package missing `outputSchema`
   - package with unsupported runtime
   - package with dependency gap
   - package with path traversal attempt
   - package with duplicate name
2. Run the compatibility check.

Expected outcome:

- Every package receives `compatible`, `adaptable`, or `rejected`.
- `adaptable` reports include actionable hints.
- `rejected` packages are not exposed as executable skills.
- Path traversal and unsupported actions are reported as security or compatibility findings.

Related contract:

- [compatibility-report.md](./contracts/compatibility-report.md)

## Scenario 6: Agent Chooses Skill Over Raw Tools

1. Provide an agent task that clearly matches a skill scenario.
2. Ensure both raw atomic tools and skill tools are available.
3. Run the ReAct path.

Expected outcome:

- The agent can discover or choose the relevant skill.
- The final answer summarizes skill-level output, not only raw tool output.
- Downstream tool/action details remain available in facts for debugging.

## Scenario 7: Failure Recovery

1. Call `skill_execute_tool` with a missing required argument.
2. Call a script action with a missing dependency fixture.
3. Call a disabled or unknown action.

Expected outcome:

- Every failure returns a typed `SkillResult`.
- `llmObservation` includes recovery guidance.
- `ledgerFacts` include `skill_execution_failed` or action failure facts.
- The agent can decide whether to retry with corrected parameters, switch skill, ask the user, or stop.

## Scenario 8: Runtime Disabled Fallback

1. Disable skill runtime in test configuration.
2. Run existing non-skill ReAct/tool tests.

Expected outcome:

- Existing atomic tool behavior still works.
- `skill_tool` and `skill_execute_tool` are not injected or are unavailable according to policy.
- No user-visible regression appears in covered non-skill tasks.

## Suggested Verification Commands

Run Java tests from repository root:

```powershell
mvn -pl ai-agent-station-study-app -am test
```

Run Python tool service tests:

```powershell
python -m pytest ai-agent-station-study-tools-python/app/tests
```

If local services or credentials are unavailable, document the skipped live checks and run the offline fixture tests instead.

## Completion Criteria

- All native and community fixture packages have deterministic load or compatibility outcomes.
- Script action happy paths cover search, analysis and artifact generation.
- Failures return recovery-friendly observations.
- Every skill execution produces structured output, facts and artifact refs where applicable.
- Disabling skill runtime preserves non-skill agent behavior.
