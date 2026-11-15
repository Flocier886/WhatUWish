## ADDED Requirements

### Requirement: OpenCLI 使用指引可被运行时发现
系统 MUST 在技能库提供 `opencli-usage`、`opencli-browser` 和 `smart-search`，使 Agent 能通过 `skills_search` 或技能索引发现，并直接通过 `skill_view` 读取经本站工具合同适配的完整主 `SKILL.md`；不得为了保留原文而额外要求读取 `references/upstream.md`。超长工具 observation MUST 保留全文到会话工作区，并向 Agent 提供可用 `workspace_read` 续读的路径；不能在 `skill_view` 内预先丢弃正文后段。
`smart-search` 的八个来源分类资料 MUST 随技能包提供，并能按需读取。

#### Scenario: 发现使用说明
- **WHEN** 用户要求查找某个平台的 OpenCLI 信息
- **THEN** Agent 能找到使用 skill，获得适合本站版本的站点与命令帮助路径

#### Scenario: 读取超长浏览器说明
- **WHEN** `opencli-browser/SKILL.md` 的正文超过单次 observation 预算
- **THEN** `skill_view` 的完整结果仍包含正文尾段，Agent 收到工作区续读路径，并可通过 `workspace_read` 获得尾段

### Requirement: 指引与实际工具合同一致
主说明 MUST 使用本站的 `browser`/`agent_browser` argv 合同，MUST 区分本机 Relay 与 Kernel 登录态，MUST NOT 要求不存在的 `code_mode` 或把 E2B `bash` 当成本机浏览器入口。

#### Scenario: 执行站点适配器
- **WHEN** Agent 已加载使用 skill 并需要读取站点内容
- **THEN** 它通过短帮助定位命令，使用 `browser` 或 `agent_browser` 的 `args` 执行，并根据真实结果回答

#### Scenario: 操作网页
- **WHEN** 站点适配器没有覆盖网页操作
- **THEN** Agent 加载浏览器 skill，先检查页面状态，再使用同一会话名执行浏览器原语，并在页面变化后重新定位元素

### Requirement: 真实替代链路可验收
变更 MUST 通过注册、文档合同和真实 Agent 任务验证新 skill 被读取且现有 OpenCLI 工具产生有效 observation；外部浏览器或登录态不可用时 MUST 明确记录边界。

#### Scenario: 真实 Agent 只读任务
- **WHEN** 运行环境具备至少一个可访问的公开站点
- **THEN** 模型调用 skill 和 OpenCLI 工具，并基于实际返回内容完成任务，测试记录 Run 与工具结果
