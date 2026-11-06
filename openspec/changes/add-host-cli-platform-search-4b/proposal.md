## Why

4A 补齐了公域搜索，但 Agent 仍不能按新版 master 的实际方式调用宿主平台 CLI 获取 X/Twitter 与 Reddit 的帖子信息。4B 将 master 已有的 `host_cli` 执行链适配到本站会话工作区与工具运行合同，让模型拿到原始命令结果和明确执行状态。

## What Changes

- 搬用 master 的 CLI 执行 Port、进程适配器、白名单、超时、代理传递、输出限长和只读命令限制。
- 增加 `host_cli` 普通工具，只在当前会话工作区已准备且白名单中的 `twitter` 或 `rdt` 可执行文件可用时装配。
- 将 CLI 的 stdout、stderr、退出码、耗时、超时及截断状态写入工具 observation 和结构化结果，便于 Agent 后续决策与 Ledger 记录。
- 对 CLI 在会话工作区新生成的文件复用本站 Artifact 登记与交付合同。
- 增加离线测试与 4B 交接记录；本阶段不下载或安装 CLI，不执行依赖登录态的真实 X/Reddit 测试。

## Capabilities

### New Capabilities

- `host-platform-cli-4b`：在会话工作区通过受配置白名单约束的宿主 CLI 执行 X/Twitter 与 Reddit 的只读操作，并返回完整执行事实。

### Modified Capabilities

无。

## Impact

影响 Java domain、infrastructure、types 与 app 模块中的工具执行、配置装配和测试；复用现有会话工作区、Artifact、工具运行事实与 Ledger。真实平台验证需要之后在运行 Java Backend 的环境中安装 `twitter-cli` 与 `rdt-cli`，并按各 CLI 的实际要求准备 X 登录态及 Reddit 可访问条件。
