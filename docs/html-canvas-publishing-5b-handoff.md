# 5B HTML Canvas 发布交接（2026-11-12）

OpenSpec：`add-html-canvas-publishing-5b`，实施任务 7/7。完成的是本地开发验收，用户最终审核与提交另计。

## 已验证的完成事实

- 对照 master 的 `GetHtmlCanvasGuideTool`、`CanvasPublishTool` 与 HTML 指南接入同名工具。本站复用会话工作区、Artifact Ledger 和已有隔离 HTML Reader；工具发布时登记现存 `outputs/` HTML，返回 Artifact ID、标题和 `openInPanel`。Live/Replay 从同一结构化结果投影 `canvas.publish.v1`，而非暴露工作区路径。
- Java 定向测试覆盖发布、重复发布幂等、越界/类型错误和不打开面板；前端定向测试及构建通过。原先的真实 Agent Run `51bd64b4-8531-4deb-801b-5b83d9f0f98c` 发布 3337 字节 HTML，Artifact `d2a0f363-66dc-3e9d-a559-395988f4a24f` 的 metadata、preview、download 均 HTTP 200，下载与工作区原文件逐字节相同。
- 为浏览器验收新建受控文件会话，真实 Agent Run `3c936394-cb96-4004-ac16-3acd20247474` 调用 `workspace_write` 和 `canvas_publish`，完成交互页面，Artifact `fb0dbe77-8b45-3518-9c05-122aec3b2037`。Replay 包含画布投影和关联文件。`canvas-publishing-real.spec.ts` 在 Edge 桌面 1440×900 与移动 390×844 均通过：历史页面打开、隔离 iframe 中按钮点击后文案变化、预览合同为 `html/v1`。

## 本阶段尚未完成及完成条件

- 实施任务无剩余。用户仍需审核产品体验并决定最终验收；尚未提交、推送或归档。5B 不包含 GenUI Tree/Patch，也不提供把任意 HTML 画布导出为 PDF/DOCX；后者由 5C 的 GenUI 导出覆盖其自身组件树，HTML 页面仍可下载原文件。

## 阶段外问题

- 后续 5C 需要 GenUI 组件树、Patch、交互与导出；5D 需要跨格式 Reader 和体验收口。旧管理接口 `/api/v1/admin/ledger/run-view` 参数绑定 500 是既有问题，正式 Replay API 可用。
- 受控会话的历史读取要求本标签持有 `X-File-Session-Token`；在另一浏览器标签或测试进程没有令牌时会返回 403，这是现有文件会话合同。跨标签长期登录/身份方案属于后续用户体系。

## 已修复且不重复挂账的中间故障

- 首次浏览器用例缺文件会话令牌，收到 403；测试改为新建受控会话并注入同一令牌后通过。早期定位器将历史操作默认视为展开状态，未找到画布按钮；改为先展开发布操作，再打开画布。桌面和移动的工作台标题结构不同，测试按实际语义分别定位后均通过。
