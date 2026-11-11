## ADDED Requirements

### Requirement: 本机浏览器 Relay 与工具装配
系统 SHALL 为本地单用户提供浏览器扩展配对、在线状态、断开与内部 RPC，并且仅在对应 OpenCLI 程序可用且扩展在线时将 `browser` 工具暴露给 Agent。

本机 Relay 使用公开的 cute-agent `adapter-host` 与 `browser-extension` 协议；网页配对消息和扩展弹窗短码认领路径 SHALL 与该版本兼容。官方 OpenCLI 的本地 daemon 模式不视为本站 Relay 的已验收运行时。

#### Scenario: 浏览器已连接
- **WHEN** 扩展完成配对并保持在线，且 OpenCLI 程序可解析
- **THEN** Agent 可调用 `browser` 的 argv 命令并获得原始执行结果与状态

#### Scenario: 浏览器未连接
- **WHEN** 扩展离线或 OpenCLI 程序不可用
- **THEN** 当前 Agent 工具集合不包含不可执行的 `browser` 工具

### Requirement: 可选的 Agent 浏览器
系统 SHALL 在配置 Kernel 与 OpenCLI 后为本地 owner 创建、恢复、查看和重置 Agent 浏览器，并提供 `agent_browser` 工具；未配置时不暴露工具。

#### Scenario: 浏览器恢复
- **WHEN** 同一 owner 再次调用 Agent 浏览器且远端会话存在
- **THEN** 系统复用其会话；远端已失效时明确标记重建

#### Scenario: 未配置外部服务
- **WHEN** Kernel Key 或 OpenCLI 程序缺失
- **THEN** Agent 工具集合不包含 `agent_browser`，前端得到可理解的不可用状态

### Requirement: 运行事实与敏感信息
系统 SHALL 保留 OpenCLI 原始退出码、stdout/stderr、耗时、超时和截断事实供 Agent 决策及历史回放；对含 Cookie、脚本执行和 CDP 凭据的结果采用 master 的脱敏边界，并将页面视图按本站交付合同处理。

#### Scenario: 执行失败
- **WHEN** OpenCLI 命令失败或超时
- **THEN** Agent observation 与 Live/Replay 保留可判断原因的错误事实

#### Scenario: 敏感命令
- **WHEN** 执行 `cookies`、`eval` 或 `exec` 命令
- **THEN** Ledger/前端结果不保存敏感原文，模型仍获得完成当前决策所需的结果

### Requirement: 平台来源验收
系统 SHALL 按 master 和实际 OpenCLI 版本逐项核对主要站点的可运行命令、登录条件、失败状态及 Agent 观察；无法取得内核或外部条件的站点 SHALL 明确记录缺口。

#### Scenario: 站点命令可用
- **WHEN** 站点命令在配置好的浏览器环境真实返回结果
- **THEN** 阶段交接记录命令、来源和 Live/Replay 证据

#### Scenario: 仅有目录说明
- **WHEN** 站点只存在于 README 或前端生成目录而没有可运行验证
- **THEN** 系统不将该站点标为已实现验收
