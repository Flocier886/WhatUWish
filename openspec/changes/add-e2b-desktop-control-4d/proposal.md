## Why

本站 3A 已有 E2B 代码沙箱，但用户无法查看并接管同一沙箱的图形桌面；Agent 遇到登录、验证码和必须手动点击的页面时无法把工作交给用户并在完成后继续。4D 要对齐 master 的桌面接管体验，同时让本站的工作台、运行事实和会话记忆保持一致。

## What Changes

- 搬用 master 的 E2B 桌面模板、noVNC 启停和 `desktop_session/open|close`，复用本站既有 owner 级沙箱管理器。
- 接入与 `code_execution` 共用 backend 的 Agent `bash`：local/E2B shell、skill 库挂载或增量同步回写、退出事实和本次文件交付；E2B 模式与桌面接管共用沙箱。
- 接入主 Agent 的 `RequestDesktopControl` 工具、等待用户操作的运行末态、接管记录及“完成后续跑”，保留原工具调用和模型可见观察。
- 在对话与工作区呈现接管请求、可交互桌面、完成状态和续跑反馈；刷新或历史回放仍能恢复接管事实。
- 对模板构建、沙箱桌面、Java 状态流转及前端交互分别验证；真实 E2B 模板与 noVNC 链路必须单独验收。

## Capabilities

### New Capabilities

- `e2b-desktop-control-4d`: E2B 桌面会话、用户接管、Agent 暂停续跑和工作台交互。

### Modified Capabilities

无。

## Impact

涉及 Python E2B 沙箱 API/模板、Java ReAct 工具与执行策略、桌面状态持久化和受控投影、前端对话与工作区、数据库迁移及 E2B 模板构建。沿用 3A 的 E2B 凭据，不要求 Kernel 或 4C Edge Relay；本阶段仍按本站本地单用户 owner 运行，正式账号体系另行接入。
