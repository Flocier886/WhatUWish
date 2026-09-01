# Quickstart: 验证 Session Chat Workspace

## 前置条件

- 在仓库根目录进入 `frontend/`。
- 已安装项目锁文件要求的 Node.js 版本，并已完成依赖安装。
- 本版本使用 Demo 数据源；无需启动 Java 服务、数据库或 artifact storage。
- 若本机没有 Playwright bundled Chromium，可设置 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指向本机 Chrome 后运行端到端测试。

## 启动

```powershell
Set-Location frontend
npm run dev
```

打开 Vite 输出地址。首屏应是当前 Session 的聊天记录和消息输入框，且左侧能找到“新建对话”；不得出现固定的右侧运行事件详情栏。

## 核心验收场景

1. 在一个已有会话提交两条不同消息，确认用户消息、Agent 进度和最终答复均按时间连续出现在同一消息流中。
2. 点击“新建对话”，确认立即进入空会话、输入框可用，并且原会话的消息没有出现在新会话中。
3. 发送一条消息后切换到另一个会话再切回，确认刚才的用户消息和后续 Agent 结果仍属于原会话。
4. 打开包含工具和 artifact 的历史会话，确认默认只显示简洁的活动摘要；展开步骤后也不出现路径、存储引用、原始 ID、下载 URL 或 artifact 正文。
5. 打开失败 Run 所在的会话，确认它作为一段失败消息保留在聊天流中，不显示为实时执行或独立错误页。
6. 在桌面收起/展开会话侧栏；在窄屏打开、关闭会话 Sheet 与活动详情 Sheet，确认不会遮挡聊天输入框或产生横向溢出。

## 自动化验证

```powershell
Set-Location frontend
npm run lint
npm run build
npm run test -- --run
npm run test:e2e
```

Playwright 必须覆盖：新建会话、跨会话隔离、同会话多 Run 连续流、工具步骤展开、失败呈现、桌面侧栏收纳和 `390x844` 移动 Sheet。截图应确认页面不包含常驻右侧详情栏，输入框不会覆盖移动 Sheet。

## 2026-07-24 验收记录

- 已使用 Demo `RuntimeDataSource` 验证：已有 Session 的历史 Run 会按 Session 水合为连续聊天内容，包含最终答复、失败消息及可展开的工具和 artifact 摘要。
- 已验证：新建对话后进入空会话；切回已有会话时不会混入其他会话的消息；桌面侧栏可收起，移动端通过会话导航 Sheet 切换。
- 已验证：桌面 `1440x900` 与移动端 `390x844` 没有横向溢出、没有常驻右侧事件详情栏；移动端输入框采用正常文档流，避免遮挡聊天记录。
- 已执行并通过：`npm run lint`、`npm run build`、`npm run test -- --run`（14 个文件、21 个测试）、`npm run test:e2e`（桌面和移动端共 10 个场景）。
- 当前开发服务器：`http://127.0.0.1:5173`（已确认响应 `200`）。

## 后端边界

当前 Demo 适配以 [session-runtime-gateway.md](contracts/session-runtime-gateway.md) 为唯一数据边界。未来后端接入必须由受控 API / SSE 适配实现会话列表、创建、会话记录和事件订阅；本次不改 Java Controller、printer、ledger、replay 或 artifact storage。
