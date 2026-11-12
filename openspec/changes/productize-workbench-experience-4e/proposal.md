## Why

4D 后，本站的任务执行、来源和文件已经具备后端事实及安全合同，但工作台仍有不可操作的搜索/输入控件、过小且层层折叠的工具过程，以及只显示元数据的文件侧栏。用户难以在一次对话中看清 Agent 做了什么、依据什么、交付了什么。4E 需要按新版 master 的实际交互路径改造工作台，并对桌面和移动端做真实验收。

## What Changes

- 会话导航提供真正的本地标题搜索、空结果反馈和键盘入口，移动抽屉可完整关闭。
- 任务输入只呈现可执行的动作，改进附件、Agent 选择、发送失败保留和窄屏布局；不将尚未接入的模式选择伪装成可用功能。
- 将普通工具与 Rich Tool 的运行过程整理为易扫描的状态行和可展开详情；参数、观察、阶段与可点击来源保持 Live/Replay 一致，工作区仍提供完整详情。
- 终答提供常显的原文复制动作及失败反馈。
- 文件交付区直接在工作区阅读后端允许预览的内容，并保留下载、状态降级和独立 Reader；不绕过 `preview.kind + preview.schemaVersion`。
- 核对移动端的会话、输入、过程、工具详情与文件阅读全路径，修复遮挡、溢出和焦点返回。
- 用户体验复审后，将会话搜索改为原位可输入控件，附件入口直接打开文件选择器；已有会话文件使用独立浮层，避免输入区跳动。
- 对照 master 图片工作台的输入、作品、设置和遮罩编辑路径，重排本站图片生成页面，并验证手机入口及生成结果放大阅读。
- 补齐图片工作台批处理后，以 master 图片请求分支为基准核对本站 Python 图片内核，并用真实 Provider 验证实际生成与交付；不能以模拟接口通过替代业务验收。

## Capabilities

### New Capabilities

- `workbench-experience-4e`: 任务输入、会话导航、运行过程、来源和产物阅读的统一交互与响应式验收合同。

### Modified Capabilities

无。

## Impact

主要涉及 `frontend/src/app`、`frontend/src/features/{sessions,agents,conversation,runtime-workspace,artifacts,image-generation-workbench}` 及样式与测试。以新版 master 的 `ConversationSidebar`、`GeneralInput`、`AgentStepTimeline`、`Dialogue/tools`、`ActionView`、`WorkspaceImageGeneration` 和文件预览为交互参考；本站保留 Runtime Event/Replay、Artifact Gateway 与后端展示投影作为数据权威。本阶段不增加新搜索 Provider、Agent 控制 API 或新文件格式。
