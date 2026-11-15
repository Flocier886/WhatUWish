# 5C 源码核对

参照路径：`D:/JavaStudy/ai-agent-master-02/ai-agent-master`，以当前本地副本为准。

| 入口 | master 事实 | 本站接法 |
| --- | --- | --- |
| 工具工厂 | `AgentToolCollectionFactory` 装配 `GetGenuiGuideTool`、`ListUiComponentsTool`、`EmitUiTreeTool`、`EmitUiPatchTool`，均为普通工具 | 会话工作区就绪时接入本站 `DefaultToolCollectionFactory`，不另造 Rich Tool |
| 输入与提示 | `GenUiGuidePayload`、`GenUiCatalog` 和 `GenUiSchema`；树接受 envelope、裸 root、JSON 字符串，补丁限 add/replace/remove；目录约 67 项 | 搬完整提示、目录和归一化，不缩成少数组件；本站结构化结果另做安全展示投影 |
| 运行消息 | master 发 `ui_tree`/`ui_patch` 给打印器，并将结构化结果存工具账本；前端 `genuiState` 将 patch 合并入最近树 | 本站没有该打印器消息类型，复用 Runtime Event `TOOL_RESULT.presentation` 与 Replay 的同版本投影，按事件顺序归并 |
| 前端 | `ui/src/components/genui/` 有 72 个 `GenUiNode` kind 分支及 Chart、Model3D、ThreeJsFrame、ParametricLab、ConceptDemo、Quiz、Form、ActionBridge 等；使用 `echarts`、`three`、`motion` | 尽量搬组件与行为，适配本站 CSS token、运行状态和文件授权 URL；需浏览器验收，不能仅编译 |
| 导出 | `AgentGenUiExportController` 接收树与 mode，`GenUiExportService` 校验后由 OpenPDF 和自带 OOXML 打包输出 PDF/DOCX；没有 GenUI HTML 导出 | 搬导出器，给本站受控会话端点接令牌；HTML 原文件仍走 5B `canvas_publish` |

外部依赖：前端 npm 包与 Java OpenPDF，均不需新 API Key。可访问的 3D 资源 URL 及浏览器 WebGL 是真实体验条件；远端模型/媒体资源不是基础协议前提。
