## Context

当前项目已完成 DeepSearch 与 Report 两个 Rich Tool 的 Java/Python 跨语言运行时、Artifact Runtime、运行账本、Live SSE、History Replay、运行工作台和 Markdown/HTML Reader。Report 阶段刚刚确认了一个重要经验：隔壁 master 已存在且可运行的业务核心时，不能只参考功能意图后另写缩减实现；必须保留核心请求、处理与异常分支，使迁入结果可对照、可审核、可验证。

隔壁 `D:\JavaStudy\ai-agent-master` 的图片能力由以下部分组成：

- Python `reactor_tool/tool/image_generation.py`：文生图、单图原生 edits、多图/遮罩多模态输入、Responses/legacy/chat 降级、响应图片抽取、远程或 Base64 图片物化、文件命名和大图片脱敏；
- Python `ImageGenerationRequest`、`/v1/tool/image_generation` 路由与测试：输入归一化及同步/SSE 入口；
- Java 图片 Tool、执行内核、Gateway、专属输出与 Replay：Agent 与工作台入口的请求规范化；
- React 图片工作台：参考图、Canvas 遮罩、批量图生图、结果画廊与分页历史。

本项目的正式边界不同：Artifact 使用 `runId + artifactId` 公开身份和 Local/S3-compatible Storage；公开事件和前端不可见 `storageKey/storageRef`、本地路径、上游图片 URL 或图片 Base64；运行过程以通用 `runtime_event_ledger` 为权威事实，Replay 由受控投影重建。因此迁入需要保留 master 核心，并替换其旧文件服务 URL、旧 Tool Output 表和浏览器直连模型配置。

## Goals / Non-Goals

**Goals:**

- 完整迁入 master 图片生成核心行为，不重新设计请求构建、模型接口降级、图片提取、二进制物化或遮罩指令逻辑。
- 让 Agent 与工作台都可通过同一 Rich Tool 生成文生图、图生图、遮罩编辑和多张图片输出。
- 将输入参考图、遮罩图和输出图片全部纳入正式 Artifact，输出图片可经统一文件服务预览、放大、下载、Live 展示和 History Replay 恢复。
- 在 Java/Python 私有 SSE 中维持稳定事件身份、连续序号、幂等与先落账后 Live 发布；图片高频字节不进入 Ledger 或 Replay。
- 使 Python 图片模型配置遵循本项目 `application.yaml -> application.local.yaml -> 环境变量` 的服务端配置方向，前端不保存或传递模型密钥。

**Non-Goals:**

- 不改写或“优化”master 的图片生成主链，也不以单一 `/images/generations` 调用代替其 Responses、native edits、chat fallback、提取与物化分支。
- 不引入多模态 RAG、图片理解问答、图像向量检索、模型训练、内容审核平台或 A2A 编排。
- 不把模型 API Key、Base URL、原始上游响应或 Base64 图片暴露给浏览器。
- 不为图片另建脱离 Run、Artifact、Ledger 与 Rich Runtime 的临时 URL 文件体系。
- 不以本阶段为由重做全局 Replay、Artifact Storage、租户授权或普通聊天上传能力。

## Decisions

### 1. master 图片核心以“整体迁入 + 窄边缘适配”实施

Python 核心以 master `image_generation.py` 为基线迁入，并要求保留以下函数族及行为：`resolve_generation_mode`、`extract_generated_images`、`generate_images`、请求构建、native edits、edit contents、primary/fallback 执行、响应解析、图片物化、MIME/扩展名推断、Data URL/Base64 规范化、文件名清洗和 raw response 脱敏。

允许修改的仅是三类边缘：

1. **配置读取**：从 master 环境变量读取调整为本项目统一 Python 配置优先级，同时保留部署环境覆盖；
2. **输入读取**：将 master 的本地路径/任意 URL 参考读取替换为 Java 授权的 Image Artifact descriptor 和本项目 Storage backend 读取；工作台上传在 Java/前端边界登记 input Artifact；
3. **输出持久化**：将 `upload_file_by_path` 替换为 `persist_bytes`/`persist_file`，输出 `ImageArtifactDescriptor` 供 Java Artifact Runtime 登记。

不在核心文件中把本项目 Java、Ledger 或前端逻辑混入生成算法。若上述边缘与 master 代码耦合，则新增薄 Adapter，而不是复制后重写主流程。

**替代方案：**按功能重新用本项目风格实现。拒绝，因为会再次丢失 master 已验证的 native edits、多接口兼容和响应形态覆盖，也不利于用户后续对照源码审核。

### 2. Image 使用专属私有 SSE，但复用通用 Rich Runtime 事实服务

Python 端定义独立版本化协议，例如：

```text
image_generation_progress_event.v1
image_generation_result.v1
image_generation_artifact.v1
```

稳定阶段固定为 `inputs_resolved`、`generation_started`、每张图片一条 `artifact_created`、`completed` 与 `failed`。每个事件携带 `executionId`、`eventId`、单调 `sequence`、发生时间、受限摘要和白名单 metadata。Java `HttpImageGenerationStreamClient` 必须校验版本、执行身份、阶段/状态白名单、稳定事件连续性和终态一致性。

Java `ImageGenerationRuntimeFactService` 负责：验证上游稳定事件、登记输出 Artifact、追加 `runtime_event_ledger`、更新专属执行投影，并只在事务提交后发布 `TOOL_PROGRESS` 与 `ARTIFACT_CREATED`。它复用 `RichRuntimeProgressRecordingService`，不复制 Ledger 写入或 Live 发布逻辑。

图片字节、Base64、输入 locator、原始模型响应、完整 prompt 均禁止进入 `presentation.data`、Runtime Event、Replay 和普通 observation。Agent observation 只描述模式、已生成数量、文件身份和后续可复用性。

**替代方案：**复用 DeepSearch 协议或仅把最终 JSON 转发给 Java。拒绝：DeepSearch 阶段和展示语义不同；仅最终 JSON 无法以每张图片的 Artifact 事实恢复 Live/History 过程。

### 3. 使用薄专属执行投影，Artifact 仍是图片文件权威

新增 `image_generation_execution` 与 `image_generation_execution_input_artifact`：

- execution 仅保存运行身份、tool invocation、Python execution、模式、尺寸、期望/实际输出计数、参考/遮罩数量、兼容降级标记、状态、摘要、错误码及时间；
- input 表以有序行保存每个输入 Artifact 和角色 `reference` / `mask`；
- 输出图不复制存储位置、图片二进制、Base64 或可访问 URL，仍由通用 `artifact_ledger`、Artifact Runtime binding 和 `runtime_event_ledger` 关联。

新增 `ImageGenerationRuntimeReplayProjector` 仅读取已提交的 image stage 事实，通过 `image.progress.v1` 受控白名单重新投影。History 不回放任何 Base64、上游 URL 或内部 locator。

**替代方案：**复用 master `tool_output_image_generation` 及 URL 列表。拒绝：该表和 URL 直接暴露机制不符合本项目 Artifact 访问边界，且会形成第二套历史真相。

### 4. 图片输入由 Java 授权，输出通过 Artifact Storage 固化

Agent 调用可接受当前 Run 可访问的图片 Artifact ID（参考图和可选遮罩图）。`ImageGenerationInputArtifactResolver` 验证 Run/session 归属、可见性、非删除状态、图片 MIME、大小预算、输入数量和 storage locator；只把受控私有 descriptor 交给 Python。Python 使用 Artifact Storage backend 读取这些 descriptor 指向的 bytes，不自行按文件名、本地路径或任意 URL 枚举或读取。

工作台上传也创建当前 workbench Run 下的 input Artifact。浏览器在上传流程中只提交文件字节给受控后端入口，随后同样由 Image Tool 引用 Artifact ID；遮罩图和参考图具有独立 Artifact 身份与输入角色。输出图片由迁入核心物化后经 `persist_bytes` 固化，再由 Java Artifact Runtime 登记为 visible output Artifact。

**替代方案：**工作台将 Data URL 直接发到 Python，上游返回 URL 直接在页面展示。拒绝：这会绕开输入可追踪性、Artifact 授权、History 与统一文件访问，且会使大图片 Base64 留在浏览器/协议状态。

### 5. 图片预览作为通用 `image/v1` Artifact 合同扩展

扩展 `ArtifactPreviewDescriptor`、`ArtifactPreviewPolicy`、Content Access API 和前端 Renderer Registry，新增精确 descriptor：

```json
{ "kind": "image", "schemaVersion": "v1" }
```

后端白名单接受正式图片 MIME（至少 PNG、JPEG、WEBP、GIF；SVG 是否开放以安全审计结论为准），metadata/Live/final/Replay 继续仅携带 descriptor 和 capability。预览 API 依据 descriptor 返回受控图片二进制响应，不将图片转换为 JSON/Base64；download 继续流式传输。

前端 `ArtifactContentDataSource` 与 `useArtifactPreview` 从纯文本状态扩展为带 content kind 的受控 preview result。`ImageArtifactRenderer` 根据 `image/v1` 获取 Blob/Object URL 并在关闭、切换、失败和卸载时释放；未知 kind/version 或当前不可访问时 fail closed，不根据 toolName、MIME 或文件名猜测 Renderer。

**替代方案：**在图片工作台直接保留上游图片 URL。拒绝：URL 可能短期失效、泄露第三方信息且不能支持本项目统一访问、软删除和回放语义。

### 6. 工作台迁入 master 交互，但通过统一 Run 执行

前端可复用 master `WorkspaceImageGeneration` 中的参考图队列、Canvas mask 绘制/保存、批量请求计划、状态管理、画廊和历史分页交互。工作台配置只保留非敏感生成参数（mode、size、count、batch mode）；不迁入 master 浏览器 API Key / Base URL / direct chat 调试模式。

工作台每个发起动作都通过后端创建/使用 Run，并将输入/输出交给同一 Image Generation Rich Tool。结果画廊、文件卡、预览、下载、运行过程和历史均消费 Runtime Event、Artifact API 和 Replay，而不是专用 URL 字段。多图批处理可以创建多个独立 execution/run 或一个带多个 output Artifact 的 execution，但需在实现前固定为可回放且分页历史无歧义的一种模型；默认倾向“一次工作台提交一个 Run，多个图片为同一 execution 的有序 Artifact”。

### 7. 长任务预算保留在服务端并独立配置

图片生成读取和总执行超时必须保留 master 的长任务量级（默认请求约 300 秒，Java 调用预算约 900 秒或更高），并配置化。不得为了单测或本地快速验收把真实运行路径收缩为极小 timeout、极小输出数或极小 Artifact 大小。测试使用 mock upstream 或专用测试配置，而不是修改生产预算。

## Risks / Trade-offs

- **[模型提供商对 Responses/native edits/chat 的支持不一致]** → 保留 master primary/fallback 顺序和测试样例；在稳定阶段和 observation 中只呈现受控失败摘要。
- **[生成图片大、耗时长，浏览器或 HTTP 连接中断]** → 输出一张即持久化并登记 Artifact；稳定阶段先落账后发布；终态和历史从账本恢复，不依赖浏览器持续连接。
- **[Base64 或原始模型响应膨胀 Runtime Event、日志或前端内存]** → 沿用 master raw response 脱敏，并在 Java presentation 白名单和前端 Blob 生命周期上双重限制。
- **[图生图参考/遮罩输入与输出身份混乱]** → 使用 input Artifact role 和有序关联表；Java resolver 验证当前 Run/session 与图片类型，Python 不接受未授权 locator。
- **[图片 Reader 成为只对生图工具有效的专用 UI]** → 以 Artifact `image/v1` 合同和 Renderer Registry 实现，任何符合合同的图片 Artifact 都可复用。
- **[工作台直接上传增加范围和复杂度]** → 复用 master 编辑交互与当前 Artifact/Runtime 组件；不同时扩展普通聊天附件、多用户治理或多模态 RAG。
- **[master 代码路径携带旧项目 URL/文件服务依赖]** → 在迁入前建立逐文件、逐函数核对清单，适配仅集中在 Adapter；Python 定向测试覆盖每种参考图输入与输出形态。

## Migration Plan

1. 部署前执行带中文注释的 `docs/sql/image-generation-rich-tool.sql`，新增专属执行与输入关联表，不修改或回填既有 Artifact/Ledger 历史。
2. 配置 Python 图片模型 endpoint、key、model 与超时，优先使用本机私有 `application.local.yaml` 或环境覆盖，不提交凭据；确认 Java/Python 的 Artifact Local/S3 设置一致。
3. 先以 mocked upstream 运行 Python、Java 与前端定向回归，再以真实受支持模型完成文生图、图生图、遮罩编辑和多图闭环。
4. 真实验收需覆盖 Java Agent、工作台、Live、History、metadata、preview、download、软删除/不可访问降级及公开响应敏感字段审计。
5. 回滚只需关闭工具装配/工作台入口并停止调用；新表和已产生 Artifact 历史保留，避免破坏已提交账本事实。无需迁移或删除既有 DeepSearch/Report 数据。

## Open Questions

- 真实部署使用的图片模型 endpoint 对 `/responses`、`/images/edits`、`/images/generations` 与 `/chat/completions` 各自支持到什么程度，将由真实验收记录能力矩阵，不在实现前假定全部支持。
- SVG 是否允许作为 `image/v1` 可内联预览需要基于浏览器安全策略再决定；默认只预览 raster 图片，SVG 仍允许下载。
- 工作台一次批处理的多个图是否保持同一 Run/Execution 的多 output Artifact，还是为每个独立编辑创建 Run；默认采用前者，若前端历史产品设计显示歧义则在 apply 前以最小改动确认。
