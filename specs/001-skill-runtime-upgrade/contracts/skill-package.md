# Contract: Skill Package

## Purpose

Defines the package shape accepted by the skill runtime before normalization into `SkillDefinition`.

## Native Package Layout

```text
runtime/skills/<skill-name>/
├── SKILL.md
├── skill.yaml
├── scripts.yaml              # optional compatibility form
├── prompts/                  # optional
├── references/               # optional
├── assets/                   # optional
├── scripts/                  # optional
└── output/                   # generated, ignored for package identity
```

## Required Files

- `SKILL.md`: Human and agent-readable instructions.
- `skill.yaml`: Structured metadata for native packages.

Community packages may omit `skill.yaml` only when a compatibility adapter can infer required metadata and produces an `adaptable` report. Such packages are not executable until normalized.

## `skill.yaml` Fields

```yaml
skillId: workspace-readme-summarizer
name: workspace-readme-summarizer
title: 工作区 README 摘要整理
description: 读取指定 README 文档，整理中文摘要，并可保存为产物
scenario: 当 Agent 需要理解某个 README 并形成可追踪摘要时使用
version: 1.0.0
owner: local
toolRequirements:
  - file_read
  - artifact_save
tags:
  - workspace
  - summary
constraints:
  - 只能读取明确指定的 README 文档
promptTemplates:
  system: prompts/system.md
inputSchema:
  type: object
  properties:
    task:
      type: string
outputSchema:
  type: object
  properties:
    finalAnswer:
      type: string
actions:
  summarize:
    type: tool-orchestration
    description: 读取 README 并生成摘要
```

## Script Compatibility Form

The runtime must also recognize community-style script declarations and normalize them into `SkillAction`.

```yaml
scripts:
  search:
    path: scripts/search.py
    runtime: python
    description: 从本地索引检索相关资料
    timeoutSeconds: 30
```

When both `skill.yaml.actions` and `scripts.yaml.scripts` exist, the normalized action names must be unique.

## Validation Rules

- `skillId`, `name`, `title`, `description`, `scenario`, `version` are required after normalization.
- `name` must be unique among enabled skills.
- `SKILL.md` must be readable and bounded by runtime read limits.
- Paths in `promptTemplates`, `references`, `assets`, `scripts` must stay inside package root.
- `toolRequirements` must reference known enabled atomic tools, unless marked as compatibility gaps.
- Script actions must declare `path`, `runtime`, and `description`.
- Unknown fields are preserved as metadata but cannot grant permissions.

## Rejection Conditions

- Missing readable instructions.
- Path traversal outside approved source root.
- Duplicate enabled skill name without explicit source priority resolution.
- Script action with unsupported runtime and no adaptation path.
- Action that requires undeclared permissions.
- Package that attempts to execute generated or hidden files as actions.
