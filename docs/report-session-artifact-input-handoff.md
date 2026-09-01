# Report 同会话历史 Artifact 输入修复交接

> 更新时间：2026-09-01
>
> 本文只记录 `fix-report-session-artifact-input` 的窄范围修复状态。未经用户明确批准，不提交、推送或归档。

## 1. 已验证的完成事实

- 已修复 `ReportInputArtifactResolver` 对显式 `inputArtifactIds` 的过窄 Run 级限制：同一 `sessionId` 中前一 Run 产生的文本输出 Artifact 现在可以作为后续 Report Run 的输入。
- Artifact 仍由 Java 从 `artifact_ledger` 解析。Python 不会查询、枚举或接收模型提供的存储 locator；输入 Artifact 也不会复制、迁移或改写其原始 Run 血缘。
- 以下边界保持不变：跨 Session、软删除、不可见、非 `output`、非文本、缺少存储定位、单文件或总大小超预算的 Artifact 仍会被拒绝。
- `ReportInputArtifactCandidateResolver` 的自动发现仍只从当前 Run 的 DeepSearch `research_source_package` 中选取候选，不会扫描或自动注入会话历史文件。
- 已执行离线 Java 定向回归：

  ```text
  mvn -o -pl ai-agent-station-study-app -am \
    -Dtest=ReportRichToolSupportTest \
    -DskipTests=false \
    -Dsurefire.failIfNoSpecifiedTests=false test
  ```

  `ReportRichToolSupportTest` 为 6/6 通过，8 模块反应堆 `BUILD SUCCESS`。覆盖同 Session 跨 Run 放行、跨 Session 拒绝、非文本输入拒绝，以及当前 Run 自动候选发现范围。

## 2. 本阶段尚未完成及完成条件

- 尚未在真实连续会话中复测，因为当前 `8091` Java 服务启动于本次编译之前，仍加载旧类；本次不擅自停止或重启用户运行中的服务。
- 用户以正常方式重启 Java 服务后，在同一 Session 中先产生文本 Artifact，再要求“基于刚才的材料生成 HTML 报告”。完成条件是 `report_tool` 直接进入 Python Report 流并生成当前 Run 的 HTML Artifact，不再出现 `report_input_forbidden`，也不依赖 Agent 改走 `artifact_save` 手写 HTML 兜底。

## 3. 不属于本阶段的事项

- 不修改 Artifact Storage、数据库表、Python Report 服务、Live/Replay 协议、前端 Renderer 或通用 `artifact_read` 权限。
- 不将 Report 的自动材料发现扩展为扫描整个会话历史。

## 4. 已修复且不应重复挂账的中间故障

- 真实 Run `b0519a7c-1be8-4470-aad2-88273280946b` 中，Artifact `48ffe1b1b23f41149317d82b800a63a9` 因“同 Session、不同 Run”被错误视为不可访问，返回 `report_input_forbidden`。该 Run 级授权限制现已移除；Session 级与其他既有安全校验仍然生效。

## 5. 运行中发现的后续体验优化

- 真实连续会话验收 Run `69a58340-f4ee-4c0a-8d66-2b440ccaa8fe` 已成功生成 `50,326` 字符、`64,823 B` 的 HTML Artifact `e6dcd88ca7cb480cbdead706cf67eff3`。Java `ReportTool` 对非耐久 Live 正文设有 `200` 个 chunk、`48,000` 字符上限；超过上限后 Python 仍继续接收模型正文并完成 HTML 清理、对象存储写入和 Artifact 创建，但前端在收到 `artifact_created` 前不再获得新的正文 delta，表现为生成末段“停顿后突然完成”。
- 该现象不是 Artifact、Ledger、事务锁或最终文件交付失败：本次 Artifact 登记到 Report Tool 成功收敛约 33ms，最终文件可正常 preview/download。它是长报告的展示进度缺口。
- 后续应独立优化 Rich Report 的展示投影：在 Live 正文预算耗尽后，提供受控且稳定的“正在整理 HTML / 正在写入交付文件”阶段反馈，再进入“文件已创建”。不得为此取消正文限流、持久化完整正文、向 Replay 恢复正文 delta，或将前端实现为直接读取对象存储。
