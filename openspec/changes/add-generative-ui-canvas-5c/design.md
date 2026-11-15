## Context

master 的 GenUI 是四个普通 Agent 工具加一套前端组件运行时：`get_genui_guide`、`list_ui_components`、`emit_ui_tree`、`emit_ui_patch`。`GenUiSchema` 把 envelope、裸 root 和常见模型偏差归一化；树和补丁经工具结果账本与 `ui_tree`/`ui_patch` 消息进入前端。React 按 `canvas_id` 重放 Patch，本地表单与控件动作默认留在界面中，显式 `send_message` 才发起新对话。master PDF/DOCX 导出从前端提交当前树，先复用 schema 校验。

本站 5B 已有普通工具结果的 `presentation` 投影、Live/Replay、会话工作台、HTML Reader 和 Artifact Ledger。本站没有 GenUI 协议、组件目录或导出入口。文件会话有独立令牌，任何新端点必须沿用该会话边界。master 的静态 HTML 发布和 GenUI 是两条创作链，不能合并为一个工具。

## Goals / Non-Goals

**Goals:** 搬入 master 完整指南、目录、schema、四个工具和可迁移的前端组件；把树/补丁作为后端拥有的版本化展示投影保存并回放；支持本地交互、显式 Agent 动作、PDF/DOCX 导出。用真实 Agent Run、浏览器和下载字节验收。

**Non-Goals:** 不把 GenUI 动作当作任意服务器命令；不新增多用户账号体系；不把 PDF/DOCX 导出误作浏览器交互的可运行副本。HTML 原文件仍由 5B `canvas_publish` 提供。

## Decisions

1. 机械复用 master `GenUiCatalog`、`GenUiSchema`、`GenUiGuidePayload`、树/补丁工具参数与校验。工具作为本站普通 `BaseTool` 装配，但 `emit_ui_tree`/`emit_ui_patch` 的结构化结果由后端投影为 `genui.tree.v1`/`genui.patch.v1`。长树不走现有 1200 字 observation；模型只见确认成功、canvas ID、节点/补丁数和继续操作指引。Run 账本保存完整受控树，前端只接版本化展示数据。
2. Patch 保持 master 的 RFC6901 风格 `add`、`replace`、`remove` 和可选 `seq`/`canvas_id`；前端按同一 Run 的工具事件顺序应用，并为历史回放保留原始树和补丁。无先前树、非法指针或版本不识别时明确降级，不改写上一版可见内容。
3. 前端优先搬 master `components/genui` 的渲染、动作、图表、教学与 Three.js 内核，改接本站 `RuntimeEvent`/`RuntimeOperation` 和 CSS token。`send_message` 使用本站现有发送动作，局部 Patch/表单只改当前组件状态；外链遵循 master 的 URL 校验。Canvas 入口可在会话内和工作台中打开，不从工具名推测动态 JSON。
4. 搬 master `GenUiExportService`、PDF/DOCX exporter。导出请求使用当前已展示树及 `mode`，服务端再验 schema、大小和会话归属；响应是原始字节和正确媒体类型。导出是用户显式下载动作，不伪装成 Agent Artifact。导出文件本身不自动进入 Artifact Ledger；若产品后来要求跨 Run 保留，另立项。

## Risks / Trade-offs

- [完整目录含 Three.js、可执行脚本帧及媒体 URL] → 按 master 的组件实现搬入并真实验证 iframe 隔离、资源 URL、错误状态；不静默把复杂组件退化成静态文本。
- [树/补丁可很大] → 延续 master 节点深度、数量和补丁数量限制，并在本站投影层设置可接受的序列化预算；超过预算清楚失败，不截断有效树却宣称成功。
- [master UI 依赖其 CSS token 与全局消息 API] → 接本站主题变量、通知和运行状态，核对每个组件类别的视觉与交互；不可仅令 TypeScript 编译通过。
- [导出与互动界面表达能力不同] → 沿用 master 文本优先的 PDF/DOCX 降级，并在用户操作文案中标明导出的是可阅读内容快照。

## Migration Plan

先装配后端工具和展示合同，再接前端组件与导出；无旧 GenUI 数据迁移。回滚可关闭四个工具和前端入口，已有 5A/5B 文件不受影响。新增依赖限 OpenPDF、ECharts、Three.js、motion 和 master 组件实际使用的包，不需要外部 API Key。

## Open Questions

master 对脚本化 ThreeJsFrame 的默认允许范围需在浏览器验收时按实际 CSP 与跨域行为确认；不能仅凭源码声明全部第三方资源可加载。
