## Why

本站已能交付静态 HTML 画布，却没有 master 的结构化 GenUI：Agent 无法生成可更新的仪表盘、图表、表单、教学演示和三维场景，用户也不能把组件树导出为正式文档。第 5C 阶段补齐这条独立于 HTML 文件的交互内容链。

## What Changes

- 接入 master 的 `get_genui_guide`、`list_ui_components`、`emit_ui_tree`、`emit_ui_patch`，搬入完整指南、组件目录和树/补丁校验语义。
- 在本站运行事实与 Replay 中持久化版本化 GenUI 树和补丁，并在会话中提供可交互的组件画布；Live、终态和历史回放显示一致。
- 搬入 master 前端组件能力与交互语义，包括数据展示、图表、表单、局部 Patch、教学动画及 3D；明确资源和脚本边界。
- 提供 GenUI 当前树的 PDF/DOCX 导出；HTML 原文件交付由 5B 的独立 Canvas 链承接，分别验证真实浏览器与文件字节。

## Capabilities

### New Capabilities

- `generative-ui-canvas`: Agent 发布并增量更新 GenUI 组件树，用户在会话和画布中交互及回放。
- `generative-ui-export`: 用户把当前 GenUI 树导出为 PDF 或 DOCX，并下载可识别文件。

### Modified Capabilities

无。

## Impact

Java 工具目录、结构化工具结果与 Runtime Event/Replay 投影、GenUI 导出 HTTP 入口；React 会话展示、组件运行时、交互动作和导出按钮；前端图表/三维依赖及 Java PDF/Office 生成依赖。沿用现有单用户开发环境，不新增外部 API Key。
