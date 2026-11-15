# 5C GenUI 交互画布交接（2026-11-12）

OpenSpec：`add-generative-ui-canvas-5c`，实施任务 13/13。本记录是本地开发验收证据；用户最终审核、提交和归档另计。

## 已验证的完成事实

- 依据 `D:/JavaStudy/ai-agent-master-02/ai-agent-master` 搬入四个普通工具、完整指南、组件目录、树/补丁归一化、72 个前端 `GenUiNode` 分支、ECharts、表单/教学组件、Model3D、ThreeJsFrame 和 PDF/DOCX 导出器。本站接入会话工具集合、版本化 `genui.tree.v1` / `genui.patch.v1` 展示投影、工作台和已有受控文件会话。
- 真实 Agent Run `5a279a6a-da6c-4058-867a-07168321677d` 按序成功发布树和补丁；采集到的 Live 与 Replay 都依次为 `genui.tree.v1:stage5-live-patch`、`genui.patch.v1:stage5-live-patch`。另一个真实 Run `7f479d63-6f2f-49c7-a9f1-275b9f1d6092` 的 Replay 有 1 棵树和 1 条补丁，末态在浏览器中可交互。
- `genui-canvas-real.spec.ts` 在 Edge 桌面 1440×900 和移动 390×844 共 4 例通过：历史画布、ECharts 非空像素、表单本地提交、教学控件、ThreeJsFrame 非空三维场景、工作台打开和 PDF 下载；阻断 Three.js 模块后仅该 iframe 显示错误，邻近图表/表单仍可见。
- 真实 Agent Run `94e4003d-df02-4d5d-b560-771d9cff0f52` 发布外部 GLB `Model3D`。`genui-model-real.spec.ts` 在桌面和移动端 2 例通过，截图确认模型非空白、完整入镜，移动端模型与整条会话均不横向溢出。
- 导出 HTTP 在 `document` 与 `deck` 模式返回原始文件：PDF 28654 字节、`%PDF`，DOCX 1547 字节、`PK`，内容类型与附件名正确；提取 PDF 正文和 DOCX `word/document.xml` 均含中文。Java 定向测试 4 项、前端投影测试 5 项通过；前端构建和 OpenSpec strict 校验通过。

## 本阶段尚未完成及完成条件

- 实施任务无剩余。用户仍需审核界面体验并决定最终验收；未提交、推送或归档。`send_message` 动作桥已接入本站发送入口，但本轮真实浏览器用例只执行表单本地动作，显式发送动作未单独做跨 Run 点击验收，可并入用户安排的后续产品大测试。

## 阶段外问题

- 5D 需对照 master 的 DOCX、表格、PDF 文件阅读体验；PPTX 原文件可下载，当前 master 文件链也未提供原生 PPTX 播放器。用户体系和跨设备会话授权不在 5C。
- ThreeJsFrame 脚本场景仍依赖浏览器可访问 Three.js 包源。当前环境到 master 使用的 jsDelivr 连接被重置，本站改用同版本 unpkg；外部包源不可用时组件明确显示错误，不影响其他内容。生产部署可考虑固定静态资源镜像。

## 已修复且不应重复挂账的中间故障

- 最初 Maven 调用被 app 模块默认 `skipTests=true` 跳过，显式 `-DskipTests=false` 后 4 项 Java 用例实际执行并通过。Playwright 首次令牌文件路径误写在 frontend 下导致跳过，修正后测试实际执行。
- 资源失败时 ThreeJsFrame 曾保持空白；增加模块超时状态并改用可访问的同版本包源后，正常场景与失败降级均通过。Model3D 首次移动截图被会话 grid 的最小内容宽度撑出视口，收紧消息 grid 与长 URL 换行后双视口宽度断言通过。
- 一个探索性 Agent Run 先误用组件目录中不存在的 `Column` / `Text`，读指南后成功改用有效组件，但因步骤预算未发送补丁；后续使用准确组件合同的 Run 已完成树和补丁的 Live/Replay 对照，不将该探索性失败作为当前故障。
