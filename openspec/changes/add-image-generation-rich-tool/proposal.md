## Why

当前平台已经具备 Report、DeepSearch 的 Rich Tool、Artifact、Ledger、Live SSE、History Replay 与运行工作台底座，但还不能把图片生成作为正式的长任务能力交付：图片无法以受控 Artifact 预览，Agent 与工作台也没有共享的文生图、图生图和遮罩编辑闭环。

隔壁 `ai-agent-master` 已提供经过实际使用的完整图片生成核心链，包括 OpenAI-compatible 多接口兼容、文生图、图生图、遮罩编辑、图片结果提取、格式归一化和文件物化。本阶段需要在保持该核心行为高一致的前提下，接入本项目的正式运行时与交付边界，而不是重新实现一个缩减版图片接口。

## What Changes

- 新增 Image Generation Rich Tool：支持 Agent 发起文生图、参考图驱动的图生图与可选遮罩编辑，生成一张或多张正式图片 Artifact。
- 整体迁入并保留 master 图片生成核心的请求构建、原生 edits、多图多模态输入、Responses/legacy/chat 降级、上游响应图片抽取、数据 URL/远程 URL 物化、MIME/扩展名推断、去重与大图片响应脱敏行为；仅在配置、输入读取、Artifact 持久化和跨语言协议边缘适配本项目。
- 新增 Image 专属执行投影、稳定阶段 SSE、Ledger 记录、Live 展示与 History Replay；图片字节、Base64、内部 locator、原始上游响应不进入 Runtime Event、Replay 或 Agent observation。
- 将 Artifact 文件服务扩展为版本化 `image/v1` 预览合同，并新增通用图片 Renderer，使生成图片能够在 Live、最终交付、运行工作台和 History Replay 中安全预览、放大和下载。
- 新增图片工作台入口，复用 master 的参考图管理、Canvas 遮罩、批量图生图、参数、画廊与历史交互，但统一通过本项目 Run、Artifact、Ledger、Rich Runtime 和受控文件 API 执行。
- 新增图片输入 Artifact 的受控接入：工作台上传的参考图和遮罩图成为正式 input Artifact；Agent 只能引用当前可访问 Run 中的图片 Artifact，Python 不自行枚举文件或访问任意本地路径。

## Capabilities

### New Capabilities

- `image-generation-rich-tool`: 基于 master 核心主链的正式文生图、图生图与遮罩编辑 Rich Tool，包含受控协议、Agent 调用、Artifact、Ledger、Live 与 Replay。
- `artifact-image-rendering`: 面向正式图片 Artifact 的 `image/v1` 预览合同、受控内容访问、前端 Renderer 与降级行为。
- `image-generation-workspace`: 通过本项目统一运行时发起图片生成、管理参考图/遮罩、展示生成结果和历史记录的工作台能力。

### Modified Capabilities

- 无。

## Impact

- Python：新增图片生成模块、版本化 SSE 路由、服务端图片模型配置、Artifact Storage 读写适配与核心迁入测试。
- Java：新增 Image Rich Tool、HTTP Stream Client、输入 Artifact Resolver、专属执行投影与 MySQL Repository、Replay Projector、SQL 建表脚本和工具装配。
- Artifact：扩展预览策略、内容 API 和公开 descriptor，新增图片二进制 preview 支持，但保持 `runId + artifactId` 身份及 locator 不外泄的边界不变。
- 前端：新增 `image/v1` Renderer，迁入并适配图片工作台交互，复用 Runtime Event / Replay、文件卡和 Reader，不直接读取存储或使用持久 URL。
- 依赖：沿用 Python `httpx`、现有 Artifact Storage 与 Java/前端基础设施；不引入前端模型密钥直连或新的独立文件服务。
