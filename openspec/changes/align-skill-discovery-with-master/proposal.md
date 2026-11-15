## Why

本站的 `skill_tool` 描述只列出前 20 个 skill，主 Agent 没有按关键词检索完整目录的工具；skill 数量增长后，模型无法稳定发现后面的能力。需要补齐参考项目的短索引、搜索和按需读取链路，再同步新的 skill 包。

## What Changes

- 在 Agent 的 system prompt 注入按字符预算压缩的可用 skill 元数据索引，不注入 `SKILL.md` 正文。
- 增加 `skills_search`，按名称、描述和标签检索已启用的 skill，返回限长的候选元数据。
- 增加 `skill_view`，按名称加载 skill 主文档，或按相对路径读取包内附属文件；保留现有 `skill_tool` 和 `skill_read_tool` 兼容入口。
- 调整 skill 工具描述与提示词，使“搜索后读取”的指令和实际可调用工具一致。

## Capabilities

### New Capabilities

- `skill-discovery`: Agent 对已安装 skill 的预算化发现、检索和按需加载。

### Modified Capabilities

无。

## Impact

涉及 Java 侧 skill 注册目录、工具工厂、ReAct system prompt 与定向测试；不新增第三方服务、密钥或前端接口，本变更不同步 OpenCLI 等 skill 包。
