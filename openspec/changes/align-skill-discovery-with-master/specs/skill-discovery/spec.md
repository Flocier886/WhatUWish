## ADDED Requirements

### Requirement: 预算化 skill 索引
系统 MUST 在主 Agent 可使用 skill 时，将已启用 skill 的名称、分类和短描述放入有字符预算的 system prompt 索引，且 MUST NOT 在索引中放入 `SKILL.md` 正文。

#### Scenario: skill 数量超过旧列表上限
- **WHEN** 注册中心存在超过 20 个已启用 skill
- **THEN** 主 Agent 可从索引或索引中的搜索指引发现后部 skill，并能通过 `skills_search` 检索到它

#### Scenario: skill runtime 未启用
- **WHEN** 本轮 Agent 不暴露 skill 工具
- **THEN** system prompt 不注入 skill 索引，也不自动暴露搜索工具

### Requirement: 元数据检索
`skills_search` MUST 检索全部已注册且已启用的 skill，按名称、描述和标签匹配，返回有数量限制的名称、短描述、分类、标签及匹配分数，且 MUST NOT 返回主文档正文。

#### Scenario: 按关键词查找 skill
- **WHEN** Agent 传入与某个 skill 名称或描述匹配的关键词
- **THEN** 工具返回该 skill 的候选元数据，并提示使用 `skill_view` 加载详情

### Requirement: 按需读取及兼容
`skill_view` MUST 按名称读取指定 skill 主文档，并可读取该 skill 包内的相对路径文件；读取 MUST 遵守本站既有路径与长度限制。现有 `skill_tool` 和 `skill_read_tool` MUST 继续可用。

#### Scenario: 搜索后读取主文档
- **WHEN** Agent 用 `skills_search` 找到名称并调用 `skill_view(name)`
- **THEN** Agent 获得该 skill 的使用说明，且搜索阶段未提前载入正文

#### Scenario: 读取附属文件
- **WHEN** Agent 调用 `skill_view(name, file_path)` 读取包内文件
- **THEN** 返回受既有路径检查和读取上限保护的文件内容
