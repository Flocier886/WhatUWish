## Context

master 的 `CanvasPublishTool` 接收已有 HTML 的 `html_path`、标题和 `open_in_panel`，不接收内联 HTML。它利用同一工作区文件的预览和下载 URL，并把打开预览作为一次工具展示。本站有 `workspace_write/edit/register`、会话工作区、Artifact Ledger、受控 HTML 下载与 sandbox Reader；差别是本站写文件后需要显式登记。

## Goals / Non-Goals

**Goals:** 保留 master 的两个工具与指南内容；让已有 HTML 一次发布即可成为可阅读、可下载的 Artifact；Live 和 Replay 都能从持久化事实恢复画布入口；保留原字节下载。

**Non-Goals:** 不实现 GenUI Tree/Patch，不让 Canvas 另建持久文件库，不将未注册的工作区路径直接暴露给浏览器。

## Decisions

1. `get_html_canvas_guide` 返回搬入的 master 完整指南，但修正其中与本站实际预览沙箱和 `workspace_write` 路径不一致的句子。`canvas_publish` 保留原参数与错误语义，校验 HTML 已存在于当前 `outputs/`。
2. `canvas_publish` 调用本站 `WorkspaceArtifactRegistrationService` 的可信调用登记入口。它用 Run+路径+哈希幂等，已由 `workspace_register` 登记的文件不重复写；产物仍由本站 Artifact API 交付。先登记再返回工具成功，失败不发虚假预览。
3. 以工具结果中的稳定 `artifactId`、标题、`openInPanel`、`mode=html` 作为展示事实；前端按 `canvas_publish` 的版本化投影打开现有 HTML Reader。Live 与 Replay 使用同一事件投影，不读取工作区或存储键。
4. HTML Reader 保持无同源权限的 iframe。下载是原始 HTML；预览副本可注入宿主兼容样式，但不得改原字节。脚本/外链是否可用以受控 CSP 与浏览器实际测试为准。

## Risks / Trade-offs

- [工作区写入未自动登记] → 发布工具补一次幂等登记；不要求 Agent 再调用 `workspace_register`。
- [HTML 自带脚本或资源与 CSP 冲突] → 真实测试并在模型指南与用户状态中如实说明，不用关闭 iframe 隔离换取表面成功。
- [原 master 预览 URL 暴露 Python 文件服务] → 站点只使用后端 Artifact API，以已有会话和存储边界交付。

## Migration Plan

启用两个新工具和展示投影；不迁移已有 HTML Artifact。回滚工具入口和展示组件后，已发布 Artifact 仍可通过原 Reader 与下载 API 使用。
