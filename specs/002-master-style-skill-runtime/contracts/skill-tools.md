# Contract: Agent-Facing Skill Tools

本契约描述 master 风格 skill runtime 暴露给 agent 的默认工具。工具名称可在实现阶段按项目命名规范微调，但语义边界必须保持稳定。

## `skill_tool`

### Purpose

用于列出可用 skill 摘要，或按名称读取某个 skill 的完整说明书和脚本摘要。

### List Request

```json
{}
```

### Detail Request

```json
{
  "skill_name": "data-analysis",
  "include_content": true,
  "include_scripts": true
}
```

### Response

```json
{
  "success": true,
  "operation": "read_manifest",
  "skills": [
    {
      "name": "data-analysis",
      "description": "Analyze spreadsheet and CSV files",
      "scriptCount": 1,
      "basePathHint": "runtime/skills/data-analysis"
    }
  ],
  "skill": {
    "name": "data-analysis",
    "description": "Analyze spreadsheet and CSV files",
    "basePathHint": "runtime/skills/data-analysis",
    "content": "# Data Analysis Skill\n...",
    "scripts": [
      {
        "scriptName": "analyze",
        "runtime": "python",
        "description": "Inspect and analyze tabular data"
      }
    ]
  },
  "llmObservation": "已读取 skill data-analysis 的说明和可用脚本摘要。"
}
```

### Rules

- 无 `skill_name` 时返回摘要列表。
- 有 `skill_name` 时返回该 skill 详情。
- 摘要列表不得默认包含所有 `SKILL.md` 全文。
- 未知 skill 必须返回可恢复提示，建议先空参调用 `skill_tool` 查看可用 skill。

## `skill_read_tool`

### Purpose

读取某个 skill 包内的文本文件。

### Request

```json
{
  "skill_name": "huchenfeng-perspective",
  "path": "references/research/index.md",
  "start_line": 1,
  "line_count": 80
}
```

### Response

```json
{
  "success": true,
  "skillName": "huchenfeng-perspective",
  "path": "references/research/index.md",
  "startLine": 1,
  "lineCount": 80,
  "content": "1 | ...\n2 | ...",
  "truncated": false,
  "llmObservation": "已读取 huchenfeng-perspective 包内 references/research/index.md。"
}
```

### Rules

- `path` 必须解析在目标 skill 根目录内。
- 超过读取限制时必须截断并提示。
- 二进制或不可读文件必须返回可恢复错误。

## `skill_list_directory_tool`

### Purpose

列出某个 skill 包内目录结构。

### Request

```json
{
  "skill_name": "ppt-generation",
  "path": "references",
  "max_depth": 2
}
```

### Response

```json
{
  "success": true,
  "skillName": "ppt-generation",
  "path": "references",
  "entries": [
    {
      "path": "references/styles.md",
      "type": "file",
      "size": 2048
    }
  ],
  "truncated": false,
  "llmObservation": "已列出 ppt-generation 包内 references 目录。"
}
```

### Rules

- 仅允许列出 skill 包内目录。
- 返回数量超过限制时必须截断并提示。

## `skill_glob_tool`

### Purpose

在某个 skill 包内按文件模式匹配路径。

### Request

```json
{
  "skill_name": "frontend-design",
  "path": ".",
  "pattern": "**/*.md"
}
```

### Response

```json
{
  "success": true,
  "skillName": "frontend-design",
  "matches": [
    "SKILL.md",
    "references/design-principles.md"
  ],
  "truncated": false,
  "llmObservation": "找到 2 个匹配文件。"
}
```

### Rules

- 匹配范围必须限制在目标 skill 根目录下。
- 匹配结果应使用相对路径返回。

## `skill_grep_tool`

### Purpose

在某个 skill 包内搜索文本内容。

### Request

```json
{
  "skill_name": "data-analysis",
  "path": ".",
  "pattern": "pivot",
  "regex": false,
  "case_sensitive": false
}
```

### Response

```json
{
  "success": true,
  "skillName": "data-analysis",
  "matches": [
    {
      "path": "SKILL.md",
      "line": 158,
      "text": "Pivot-style Analysis"
    }
  ],
  "truncated": false,
  "llmObservation": "找到 1 条匹配结果。"
}
```

### Rules

- 支持普通文本搜索和正则搜索。
- 匹配数量超过限制时必须截断并提示。
- 搜索失败不能中断主 agent 链路。

## `skill_script_runner_tool`

### Purpose

执行某个 skill 已注册的脚本。

### Request

```json
{
  "skill_name": "community-script-fixture",
  "script_name": "summarize",
  "arguments": {
    "input": "README.md"
  },
  "argv": [],
  "timeout_seconds": 120
}
```

### Response

```json
{
  "success": true,
  "skillName": "community-script-fixture",
  "scriptName": "summarize",
  "runtime": "python",
  "exitCode": 0,
  "summary": "脚本执行成功，生成 1 个结果文件。",
  "stdout": "...",
  "stderr": "",
  "artifactRefs": [
    {
      "fileName": "summary.txt",
      "path": "output/summary.txt",
      "producer": "skill_script_runner_tool"
    }
  ],
  "llmObservation": "脚本 summarize 执行成功，已生成 summary.txt。"
}
```

### Rules

- 请求只能提供 `skill_name` 和 `script_name`，不得提供任意脚本路径作为执行目标。
- 系统必须从 registry 中解析脚本路径。
- 未知脚本、禁用脚本、非法参数、超时和运行失败都必须返回结构化失败信息。
- 执行产物必须以 `artifactRefs` 形式返回。

## Compatibility Rule: `skill_execute_tool`

`skill_execute_tool` 可保留为兼容或高级封装入口，但默认 agent prompt 和工具说明不得引导普通 skill 使用优先调用它。普通 skill 使用流程应优先采用本契约中的 master 风格工具链。
