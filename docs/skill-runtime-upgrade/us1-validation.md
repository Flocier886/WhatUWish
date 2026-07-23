# US1 Validation: Formal Skill Capability

本验证关注 skill 作为正式能力单元的最小闭环。

## 目标

- registry 能扫描 `runtime/skills`。
- parser 能读取 `skill.yaml`、`SKILL.md`、prompt templates 和 `actions`。
- `skill_tool` 能列出 skill 摘要，并按需读取详情。
- `skill_execute_tool` 能传递 `skill_name`、`action_name`、`execution_mode` 和结构化参数。
- `SkillExecutor` 返回 `SkillExecutionResult`，包含 `skillExecutionId`、`skillVersion`、`selectedActionName`、`usedTools`、`usedActions`、`ledgerFacts`。

## 推荐命令

```powershell
mvn -pl ai-agent-station-study-app -Dtest=SkillPackageParserTest,SkillRegistryValidationTest,SkillToolDiscoveryTest,SkillRegistryTest,SkillToolTest,SkillExecuteToolTest test
```

## 通过标准

- `workspace-readme-summarizer` 和 `community-script-fixture` 可被 registry 识别。
- disabled 或 rejected skill 不会暴露给 agent。
- `skill_tool` 默认不返回完整 `SKILL.md`，只返回摘要和 action summary。
- `skill_execute_tool` 的结构化输出包含 action 和版本信息。
