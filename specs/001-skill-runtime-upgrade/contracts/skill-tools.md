# Contract: Skill Tools

## Purpose

Defines how agents discover and execute skills through tool-facing contracts.

## `skill_tool`

### Intent

Capability discovery and inspection. It does not execute a skill.

### Request: List Skills

```json
{}
```

### Response: List Skills

```json
{
  "success": true,
  "status": "success",
  "llmObservation": "已获取可用 skill 列表，可继续选择合适的 skill。",
  "structuredOutput": {
    "skills": [
      {
        "skillId": "workspace-readme-summarizer",
        "name": "workspace-readme-summarizer",
        "title": "工作区 README 摘要整理",
        "description": "读取指定 README 文档并整理摘要",
        "scenario": "理解 README 并生成可追踪摘要",
        "version": "1.0.0",
        "tags": ["workspace", "summary"],
        "constraints": ["只能读取明确指定的 README 文档"],
        "actions": [
          {
            "actionName": "summarize",
            "actionType": "tool-orchestration",
            "description": "读取 README 并生成摘要"
          }
        ]
      }
    ],
    "count": 1
  }
}
```

### Request: Inspect Skill

```json
{
  "skill_name": "workspace-readme-summarizer",
  "include_content": false,
  "include_actions": true,
  "include_references": false
}
```

### Response: Inspect Skill

```json
{
  "success": true,
  "status": "success",
  "llmObservation": "已获取 skill workspace-readme-summarizer 的定义，可据此决定是否执行。",
  "structuredOutput": {
    "skillId": "workspace-readme-summarizer",
    "name": "workspace-readme-summarizer",
    "title": "工作区 README 摘要整理",
    "description": "读取指定 README 文档并整理摘要",
    "scenario": "理解 README 并生成可追踪摘要",
    "version": "1.0.0",
    "inputSchema": {"type": "object"},
    "outputSchema": {"type": "object"},
    "tools": ["file_read", "artifact_save"],
    "tags": ["workspace", "summary"],
    "constraints": ["只能读取明确指定的 README 文档"],
    "promptTemplateKeys": ["system"],
    "actions": [],
    "content": null
  }
}
```

### Failure Response

```json
{
  "success": false,
  "status": "failed",
  "errorCode": "skill_not_found",
  "errorMessage": "Skill not found: unknown-skill",
  "llmObservation": "未找到 skill unknown-skill。请先列出可用 skill 或选择其他能力。",
  "structuredOutput": {
    "skillName": "unknown-skill",
    "recoveryHint": "Call skill_tool without skill_name to list available skills."
  }
}
```

## `skill_execute_tool`

### Intent

Execute a registered skill as a high-level capability. The tool may run internal tool orchestration or invoke declared script actions.

### Request

```json
{
  "skill_name": "workspace-readme-summarizer",
  "action_name": "summarize",
  "arguments": {
    "task": "读取 README 并生成摘要",
    "readme_path": "README.md",
    "artifact_name": "readme-summary"
  },
  "execution_mode": "auto"
}
```

### Response

```json
{
  "success": true,
  "status": "success",
  "finalAnswer": "已完成 README 摘要整理。",
  "llmObservation": "workspace-readme-summarizer 已完成，生成了 readme-summary 产物。",
  "summary": "workspace-readme-summarizer executed with action summarize.",
  "structuredOutput": {
    "skillExecutionId": "uuid",
    "skillName": "workspace-readme-summarizer",
    "skillVersion": "1.0.0",
    "selectedActionName": "summarize",
    "usedTools": ["file_read", "artifact_save"],
    "usedActions": ["summarize"],
    "artifactRefs": ["artifact://readme-summary"],
    "finalAnswer": "已完成 README 摘要整理。"
  },
  "ledgerFacts": [
    {
      "factType": "skill_execution_finished",
      "skillExecutionId": "uuid",
      "skillName": "workspace-readme-summarizer",
      "skillVersion": "1.0.0",
      "status": "success"
    }
  ],
  "artifactRefs": ["artifact://readme-summary"]
}
```

### Failure Response

```json
{
  "success": false,
  "status": "failed",
  "errorCode": "skill_invalid_arguments",
  "errorMessage": "readme_path is required",
  "llmObservation": "skill 参数缺少 readme_path。请补充 README 文件路径后重试。",
  "structuredOutput": {
    "skillExecutionId": "uuid",
    "skillName": "workspace-readme-summarizer",
    "recoveryHint": "Provide readme_path in arguments."
  },
  "ledgerFacts": [
    {
      "factType": "skill_execution_failed",
      "skillExecutionId": "uuid",
      "skillName": "workspace-readme-summarizer",
      "status": "failed",
      "errorCode": "skill_invalid_arguments"
    }
  ]
}
```

## Rules

- `skill_execute_tool` must reject unknown skills, disabled skills, disabled actions, undeclared actions and invalid arguments.
- `execution_mode=auto` lets the skill runtime choose between tool orchestration and declared default action.
- `action_name` is required when more than one executable action matches and no default exists.
- Tool recursion is blocked: a skill-scoped tool collection must not include `skill_execute_tool` unless explicitly supported by future multi-skill orchestration policy.
- `llmObservation` must be concise and recovery-friendly.
- `structuredOutput` and `ledgerFacts` must be present for success and failure.
