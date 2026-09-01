# Contract: Skill Package Format

本契约描述本轮支持的社区风格 skill 包结构。目标是让开发者能用轻量目录结构接入 skill，而不是为每个 skill 编写项目专属业务类。

## Recommended Layout

```text
runtime/skills/<skill-name>/
|-- SKILL.md
|-- scripts.yaml
|-- scripts/
|   |-- run.py
|   `-- helper.js
|-- references/
|   `-- guide.md
|-- assets/
|   `-- example.png
|-- tools/
|   `-- helper.py
`-- README.md
```

## Required File: `SKILL.md`

### Front Matter

```markdown
---
name: data-analysis
description: Analyze spreadsheet and CSV files.
---

# Data Analysis Skill

Use this skill when...
```

### Rules

- `name` 必须存在，且在已启用 skill 中唯一。
- `description` 必须存在，用于 agent 选择阶段。
- Markdown 正文是 agent 使用 skill 的主要说明材料。
- `SKILL.md` 不应依赖只有人类知道的外部上下文。

## Optional File: `scripts.yaml`

### Map Form

```yaml
scripts:
  analyze:
    path: scripts/analyze.py
    runtime: python
    description: Inspect and analyze tabular files.
```

### List Form

```yaml
scripts:
  - name: analyze
    path: scripts/analyze.py
    runtime: python
    description: Inspect and analyze tabular files.
```

### Field Aliases

- 脚本名: `name`、`script_name`
- 脚本路径: `path`、`script`、`relative_path`
- 描述: `description`、`desc`

### Rules

- `path` 必须相对 skill 根目录，并且解析后仍在 skill 根目录内。
- `runtime` 必须属于受支持运行类型。
- 显式声明可补充或覆盖自动扫描得到的脚本描述。
- 同名脚本冲突必须可诊断。

## Optional Directory: `scripts/`

系统可自动扫描 `scripts/` 中支持扩展名的脚本。

### Supported Runtime Mapping

| Extension | Runtime |
|-----------|---------|
| `.py` | `python` |
| `.js` / `.mjs` / `.cjs` | `node` |
| `.sh` | `shell` |
| `.ps1` | `powershell` |
| `.bat` / `.cmd` | `bat` |

### Rules

- 自动脚本名默认来自文件名。
- 自动扫描脚本若缺少描述，可使用通用描述，但建议通过 `scripts.yaml` 显式补充。
- 不支持扩展名的文件不得作为可执行脚本暴露。

## Optional Directory: `references/`

用于放置 agent 可按需读取和搜索的参考资料。

### Rules

- 文本资料可通过 `skill_read_tool` 和 `skill_grep_tool` 按需读取。
- 大文件需要受读取上限保护。
- references 不应在 skill 列表阶段默认完整注入。

## Optional Directories: `assets/` and `tools/`

- `assets/`: 图片、模板、静态资源或示例文件。
- `tools/`: 辅助脚本、索引构建工具或 skill 内部工具。

### Rules

- 二进制 asset 不默认作为文本返回。
- `tools/` 下文件不自动等于可执行脚本，除非被脚本发现机制注册。

## Invalid Package Behavior

以下情况必须阻止 skill 暴露给 agent，或将其标记为不可用：

- 缺少 `SKILL.md`。
- `SKILL.md` 缺少 `name` 或 `description`。
- skill 名称重复。
- 脚本路径越过 skill 根目录。
- 脚本 runtime 不受支持且无降级策略。

系统应返回可诊断信息，帮助开发者修复包结构。
