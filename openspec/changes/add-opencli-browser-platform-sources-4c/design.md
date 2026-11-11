## Context

本站已具备 4B 的 `CliExecutionPort`、会话工作区、Artifact Ledger 和 Runtime Event/Replay。4C 已接入浏览器 Relay、OpenCLI 工具及 Kernel 会话，但尚未完成外部运行时的真实验收。本地 master 副本缺少 `adapter-host/`、`browser-extension/`；cute-agent GitHub `master` 已公开两者。本站暂时是本地单用户环境，没有正式账号体系。

## Goals / Non-Goals

**Goals:** 搬用 master 的两条浏览器执行路径和前端连接体验，复用 4B CLI Port；在本站运行事实与 Artifact 合同中保留浏览器结果；按实际 OpenCLI 命令核对平台来源。支持先完成代码再由用户安装、配置和真实验收。

**Non-Goals:** 本阶段不实现正式登录/多租户，不把 4D E2B 桌面接管并入，不发明统一社交来源 DTO，也不因为生成目录展示站点就宣称站点可用。

## Decisions

1. **本地单用户归属。** 服务端配置稳定的单用户浏览器 owner，Controller 和异步 Agent 执行都使用服务端值。沿用 master 按 owner 隔离 Relay/Kernel 会话的形态；不从客户端 `sessionId`、文件令牌或工具参数取 owner。正式账号系统接入时替换 owner 解析入口。
2. **本机 Relay。** 搬 master 的配对 token、状态、WebSocket、RPC 转发和 `BrowserTool`。仅在 OpenCLI 可解析且当前 owner 的扩展在线时向 Agent 装配；浏览器进程传入 relay URL、owner、内部 secret 与独立缓存目录。前端以紧凑连接控件展示连接、配对和断开。
3. **Kernel 可选链。** 搬 master 的用户浏览器会话模型、创建/恢复/重置、Profile 配置和 `AgentBrowserTool`；凭据仅在后端配置，CDP WSS 仅传 OpenCLI 子进程且从工具输出中擦除。数据库仅保存稳定映射，不保存 CDP 地址。无 Key 时不装配工具。
4. **OpenCLI 命令。** 搬 `OpenCliArgv` 追加 JSON 格式参数、敏感 `cookies/eval/exec` 输出的 Ledger 脱敏及 `list`/`--help` 指引。本机 Relay 必须由公开的 cute-agent `adapter-host` 定制 OpenCLI 命令端解析；官方 npm OpenCLI 不消费 `OPENCLI_RELAY_*`。本站前端按公开扩展的 `cute`/`cute-extension` 配对消息接入，并兼容扩展弹窗的 `/api/agent/browser/claim`。不额外收紧 master 的通用浏览器工具能力。
5. **运行输出。** 工具结果按本站 `ToolResultPayload` 留下 stdout/stderr、退出码、超时与截断，页面树/截图经本站 Runtime Event 与 Artifact 投影展示。现有 4B CLI Port 仅作兼容扩展，不影响 `host_cli`。

## Risks / Trade-offs

- [本地单用户模式不适合公开多人部署] → 配置明确标记为开发模式；上线前接正式用户身份并逐项验证归属。
- [OpenCLI 版本或扩展协议不匹配] → master 目标版本 1.8.8；外部安装后核对 manifest、`list`、浏览器往返与站点命令，再标记验收。
- [Kernel 外部费用、网络和登录状态] → 可选启用；无 Key 时保持工具不可见，实际服务需用户配置后验收。
- [平台接口改变] → 逐站记录可运行命令和失败原因，不把 UI 目录等同可用能力。

## Migration Plan

先完成离线代码与定向测试；由用户从固定的 cute-agent 源码版本构建 `adapter-host` 和 `browser-extension`、配置本机 Relay secret 和可选 Kernel Key/Profile，随后按本机、云端、代表性站点顺序进行真实验证。未配置时不向 Agent 装配对应工具；可关闭 `reactor.opencli.enabled`、`reactor.browser-relay.enabled` 或 `reactor.agent-browser.enabled` 回退。

## Open Questions

正式账号系统的用户 ID、浏览器会话治理和容器部署由后续阶段确定。OpenCLI 各站点实际支持范围，待用户安装后与真实运行结果核对。
