# Contract: Registered Skill Script Runner

本契约描述注册脚本执行请求和响应。脚本运行器可以复用现有 Python tool runtime，但对 agent 和 Java 主链路必须呈现稳定协议。

## Request

```json
{
  "requestId": "skill-run-20260715-001",
  "skillName": "community-script-fixture",
  "skillBasePath": "runtime/skills/community-script-fixture",
  "scriptName": "summarize",
  "scriptPath": "runtime/skills/community-script-fixture/scripts/summarize.py",
  "runtime": "python",
  "arguments": {
    "input": "README.md"
  },
  "argv": [],
  "timeoutSeconds": 120
}
```

## Request Rules

- `scriptPath` 必须由 Java registry 从 `skillName + scriptName` 解析得到，不能来自 agent 原始输入。
- `scriptPath` 必须位于 `skillBasePath` 内。
- `arguments` 必须是结构化对象。
- `argv` 必须是字符串列表。
- `timeoutSeconds` 缺省时使用系统默认值，超过系统上限时应被拒绝或裁剪。

## Runtime Environment

脚本运行器应向脚本提供稳定环境信息：

```text
SKILL_ARGUMENTS_JSON
SKILL_ARGUMENTS_FILE
SKILL_WORKSPACE
SKILL_OUTPUT_DIR
```

### Rules

- `SKILL_ARGUMENTS_JSON` 包含结构化参数 JSON。
- `SKILL_ARGUMENTS_FILE` 指向参数文件。
- `SKILL_WORKSPACE` 表示脚本运行工作区。
- `SKILL_OUTPUT_DIR` 表示推荐输出目录。
- 实现可选择在原包隔离副本或受控工作区运行，但不得让 agent 任意修改 skill 根目录之外的文件。

## Success Response

```json
{
  "requestId": "skill-run-20260715-001",
  "skillName": "community-script-fixture",
  "scriptName": "summarize",
  "runtime": "python",
  "success": true,
  "status": "success",
  "exitCode": 0,
  "stdout": "summary generated",
  "stderr": "",
  "summary": "脚本执行成功，生成 1 个摘要文件。",
  "durationMillis": 830,
  "artifactRefs": [
    {
      "fileName": "summary.txt",
      "path": "output/summary.txt",
      "contentType": "text/plain",
      "size": 1024,
      "producer": "skill_script_runner"
    }
  ]
}
```

## Failure Response

```json
{
  "requestId": "skill-run-20260715-002",
  "skillName": "community-script-fixture",
  "scriptName": "timeout",
  "runtime": "python",
  "success": false,
  "status": "timeout",
  "exitCode": null,
  "stdout": "",
  "stderr": "Timed out after 5 seconds",
  "summary": "脚本执行超时。可缩小输入范围或提高允许超时时间后重试。",
  "durationMillis": 5000,
  "failureType": "timeout",
  "artifactRefs": []
}
```

## Failure Types

| failureType | Meaning |
|-------------|---------|
| `unknown_skill` | skill 不存在或未启用 |
| `unknown_script` | 脚本未注册到该 skill |
| `path_denied` | 脚本路径越过 skill 根目录或不被允许 |
| `invalid_arguments` | 参数结构不符合脚本要求 |
| `runtime_unavailable` | 当前环境不支持指定 runtime |
| `runtime_error` | 脚本进程失败 |
| `timeout` | 脚本执行超时 |
| `artifact_error` | 产物收集或保存失败 |

## Ledger and Artifact Mapping

脚本运行结果应可映射到：

- `llmObservation`: 面向 agent 的简洁成功或失败说明。
- `structuredOutput`: 完整脚本执行状态、输出摘要和诊断信息。
- `ledgerFacts`: skill、script、status、duration、failureType、artifactCount 等事实。
- `artifactRefs`: 可交付产物引用。

## Security Rules

- 不允许 agent 输入任意脚本路径。
- 不允许脚本路径越过 skill 根目录。
- 不允许无上限执行时间。
- 不允许把敏感长参数或完整大输出无节制写入 observation。
- 失败必须返回结构化结果，而不是抛出导致主 agent 会话中断的未处理异常。
