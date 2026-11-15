## Context

参考项目把 skill 的短索引放入 system prompt，由 `skills_search` 查询目录、`skill_view` 加载正文或附属文件。本站已有 `DefaultSkillRegistry`、`skill_tool` 和 `skill_read_tool`，但工具描述只列前 20 项；现有 ReAct 提示词没有完整目录索引。skill 包同步将在本变更之后进行。

## Goals / Non-Goals

**Goals:**
- 主 Agent 在第一轮能看到有预算的 skill 索引，并能搜索未出现在索引详情中的 skill。
- 搜索仅给元数据，读取按需返回正文或包内文件；沿用现有路径检查和读取上限。
- 保留旧工具调用，供现有流程和会话继续使用。

**Non-Goals:**
- 不迁移 skill 包、不增加向量检索、不引入会话级 skill 禁用状态或新前端配置面板。

## Decisions

1. 搬用参考项目 `SkillPromptIndexBuilder` 的三级预算策略和 `SkillCatalogSearch` 的名称、描述、标签打分规则，适配本站 `SkillDefinition`。分类从已有 front matter 或 `skill.yaml` 读取；缺省归入 `general`。
2. `skills_search` 查询本站注册中心的全部已启用 skill，默认 10、上限 25，描述限长。初始索引限 6000 字符；即使索引压缩或超过 200 项，搜索仍覆盖全部注册项。
3. 新的 `skill_view` 是已有 `skill_tool` 正文读取和 `skill_read_tool` 附件读取的薄入口；旧工具保留。初始工具 schema 中不重复塞目录，索引只注入 system prompt 一次。
4. 只有本轮工具集中存在 `skill_view` 时才注入索引。skill runtime 关闭时不注入，也不自动暴露搜索/读取工具。ReAct 的现有提示词说明同步改成实际工具名。

## Risks / Trade-offs

- [索引字符预算压缩可能隐藏个别名称] → system prompt 明示 `skills_search`，搜索覆盖完整注册目录。
- [旧调用与新调用并存可能让模型犹豫] → prompt 明确首选搜索/读取，新旧工具保留作兼容。
- [本站 `maxReadChars` 可能截断特别长的 SKILL.md] → `skill_view` 沿用现有读取边界，结果标明截断，后续可按需读取包内文件。

## Migration Plan

无需数据库迁移或新配置。代码部署后自动增加两个工具；回滚代码即可恢复旧入口。skill 包保持原状。
