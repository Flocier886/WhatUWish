## Context

master 的 4D 链路由 E2B 复合桌面模板、Python `desktop_session/open|close`、Java `RequestDesktopControl` 的等待/续跑记录、对话接管卡片和工作区 noVNC 预览组成。本站已有 owner 级 E2B 沙箱管理器、会话工作区、Working Memory、Ledger、Live/Replay 和前端双栏工作台，但没有接管状态机。4C 的 Edge Relay 与 Kernel 均不是 4D 的桌面来源。

## Goals / Non-Goals

**Goals:** Agent 请求人工操作时保存可恢复事实，用户操作同一 E2B 桌面并确认后 Agent 继续；刷新、回放、超时和重复提交有确定结果；桌面在桌面/移动工作台均可操作。按 master 搬用模板、API、工具和交互语义，只对本站执行模型、DTO 和界面作适配。

**Non-Goals:** 本阶段不重构其他页面，不把 4C 本机 Edge 登录态复制到 E2B，不实施正式多用户身份系统，不把桌面 URL 放入模型观察，也不将一次接管当作最终回答。

## Decisions

1. **桌面环境。** 使用 master 的 `code-interpreter-v1` 叠加 XFCE、noVNC、Chromium 与 OpenCLI 的复合模板，保留 3A `run_code()` 能力。Python 直接复用 `UserSandboxManager` 的 owner lease、`enter_user_operating`/`exit_user_operating`；`open` 校验 6080 服务并返回 URL/hold 截止时间。独立模板建成并 smoke test 通过后才切换运行时 `E2B_TEMPLATE`，失败时保持旧模板。
   Agent `bash` 沿用 master 的 `command`、`timeout_sec` 与 local/E2B backend 选择；E2B 使用同一 `code:sessionId` owner、`commands.run` 和会话目录，local 在 Python 服务进程的会话工作区运行子进程。已注册 skill 的目录由 Java 服务间传给 Python：local 建立并清理 `skills/` 链接视图，E2B 按引用增量上传并把变更回写原库。Python 只把本次 `outputs/` 变更交给本站 Artifact 桥；这是本站工作区文件交付合同，不影响 shell 对沙箱内其他路径的操作。
2. **接管状态。** 参考 master 的独立附属记录：`PENDING → RESUME_PENDING → RESUMING → COMPLETED`，另有取消/失败/过期。记录关联源 Run、会话、toolCallId、owner、原因、流地址和续跑标识；Ledger 仍是执行事实来源。使用条件更新保障重复“我已完成”返回同一续跑 ID，同一请求只能启动一次续跑。
3. **Agent 暂停与续跑。** `RequestDesktopControl` 仅在 E2B 桌面可用时装配，且须为本轮唯一工具调用。调用 Python 打开桌面后以明确的等待信号结束当前 Run，写入模型可见的等待观察与 `WAITING_USER_INPUT` 末态；续跑从同会话 Working Memory 恢复，替换为“用户已完成”工具观察，再由新 Run 继续推理。本站继续用既有 ReAct/执行服务，不复制 master 的分发器类型。
4. **前端投影与体验。** 后端投影稳定的 `desktop_control/v1` 接管数据。对话中展示原因、等待/完成/失败状态与“在工作区查看”“我已完成”；工作区提供真正可交互的 noVNC iframe、展开视图和新窗口入口，移动端可操作。刷新读取 pending API；完成后由既有 Runtime SSE/Replay 连接续跑。只显示后端给出的受控 URL，不读取存储或内核凭据。
5. **前端整体治理顺序。** 4D 同时完成此功能的交互；4D 验收后单独做一次对照 master 的工作台体验审计，形成按用户路径排序的改造任务，再和第 5/6 阶段的产物/协作能力同步实施。避免把全站视觉重做混入 E2B 状态链。

## Risks / Trade-offs

- [E2B 复合模板构建时间、免费额度或 noVNC 端口不可用] → 先离线/假沙箱回归，再单独构建和真实 smoke test；未完成时不声称 4D 真实闭环。
- [源 Run 已结束、模型消息与工具调用不配对] → 明确保留 toolCallId 与等待观察，续跑时替换观察；以跨 Run 测试校验。
- [用户离开页面或重复点击] → 状态持久化、pending 查询、幂等完成与续跑认领；前端区分处理中和完成。
- [当前本地单用户 owner 不适于公开多人部署] → 沿用 4C 的开发归属入口，正式账号阶段再接用户身份。

## Migration Plan

先建表并部署 Python/Java/前端；不开启桌面工具时原 3A E2B 行为不变。构建 master 复合模板并通过 smoke test 后，在既有本地私密配置切换模板别名，重启 Python 服务，按“打开桌面→用户操作→确认→续跑→Live/Replay”真实验收。回滚时关闭桌面工具装配并切回先前 E2B 模板，保留历史接管记录供回放。

## Open Questions

真实模板构建后需核对本 E2B 账户可用的桌面模板别名、免费额度和 noVNC 访问条件；这些不能靠代码静态检查替代。
