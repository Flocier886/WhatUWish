# Contract: Script Action

## Purpose

Defines execution of a declared script action inside a registered skill.

## Script Action Definition

```json
{
  "actionName": "search",
  "actionType": "script",
  "description": "从本地索引检索相关资料",
  "runtime": "python",
  "relativePath": "scripts/search.py",
  "inputSchema": {
    "type": "object",
    "properties": {
      "query": {"type": "string"},
      "top_k": {"type": "integer"}
    },
    "required": ["query"]
  },
  "timeoutSeconds": 30,
  "artifactPolicy": "optional",
  "dependencyHints": ["requires local vector index"],
  "riskLevel": "medium",
  "enabled": true
}
```

## Execution Request

```json
{
  "requestId": "request-id",
  "skillExecutionId": "skill-exec-id",
  "skillName": "huchenfeng-perspective",
  "skillVersion": "1.0.0",
  "skillBasePath": "D:/JavaStudy/ai-agent-station-study/runtime/skills/huchenfeng-perspective",
  "actionName": "search",
  "scriptPath": "scripts/search.py",
  "runtime": "python",
  "arguments": {
    "query": "苹果人和安卓人",
    "top_k": 5
  },
  "argv": [],
  "timeoutSeconds": 30,
  "artifactPolicy": "optional"
}
```

## Execution Response

```json
{
  "requestId": "request-id",
  "skillExecutionId": "skill-exec-id",
  "skillName": "huchenfeng-perspective",
  "skillVersion": "1.0.0",
  "actionName": "search",
  "runtime": "python",
  "success": true,
  "status": "success",
  "exitCode": 0,
  "stdout": "bounded stdout",
  "stderr": "",
  "summary": "已检索到 5 条相关资料。",
  "structuredOutput": {
    "matches": 5
  },
  "artifactRefs": [
    {
      "artifactRef": "artifact://search-results",
      "artifactName": "search-results.md",
      "artifactType": "markdown",
      "role": "supporting"
    }
  ],
  "recoveryHint": null,
  "errorCode": null,
  "errorMessage": null
}
```

## Failure Response

```json
{
  "requestId": "request-id",
  "skillExecutionId": "skill-exec-id",
  "skillName": "huchenfeng-perspective",
  "skillVersion": "1.0.0",
  "actionName": "search",
  "runtime": "python",
  "success": false,
  "status": "failed",
  "exitCode": 2,
  "stdout": "",
  "stderr": "missing query",
  "summary": "脚本参数缺少 query。",
  "structuredOutput": {},
  "artifactRefs": [],
  "recoveryHint": "Provide query in arguments.",
  "errorCode": "script_invalid_arguments",
  "errorMessage": "query is required"
}
```

## Policy Rules

- The runtime must resolve `scriptPath` from a registered `SkillAction`, not from arbitrary user input.
- `skillBasePath + scriptPath` must stay inside the skill package root.
- Runtime must be allowlisted by policy.
- Arguments must match action `inputSchema`.
- Timeout must not exceed policy cap.
- Scripts may emit artifacts only according to `artifactPolicy`.
- stdout and stderr returned to LLM must be bounded; full logs may be stored as artifacts if needed.
- Missing dependencies return `status=blocked` with `errorCode=script_dependency_missing`.
- Timeout returns `status=timeout` with recovery guidance.
