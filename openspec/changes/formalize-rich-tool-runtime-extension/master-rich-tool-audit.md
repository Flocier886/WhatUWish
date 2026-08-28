# Master Rich Tool 只读审计

审计时间：2026-08-28。参考目录为 `D:\JavaStudy\ai-agent-master`，仅用于理解职责与验证扩展边界；本变更不复制其中的业务实现、数据库设计或 URL 文件访问模型。

## Report

- Java Agent Tool 入口为 `Reactor-agent-domain/.../tool/common/ReportTool.java`；Python API 为 `POST /report`，核心生成器为 `reactor_tool/tool/report.py`。
- 输入包含任务、参考文件、输出文件名/描述和 `html`、`markdown`、`ppt` 文件类型。Python 将参考文件下载并截断后调用模型生成内容；HTML/PPT 终态在上传前经过 HTML 清理。
- 流式过程是 token 或按时间聚合的文本增量，终态 SSE 才携带 `content`、`fileInfo` 与 `isFinal=true`。最终文件经 Python 既有文件服务上传。
- Java 使用 `ReportToolOutput(fileType, summary, content, fileRefs)` 保存终态语义，`ReportToolInvocationProjector` 用终态内容与文件引用恢复回放。

## 图片生成

- Java Agent Tool 入口为 `Reactor-agent-domain/.../tool/common/ImageGenerationTool.java`；Python API 为 `POST /image_generation`，核心为 `reactor_tool/tool/image_generation.py`。
- 输入支持 `prompt`、`images/edits`、参考图、遮罩图、输出名/描述、尺寸、数量和模型。Python 根据模式构造 OpenAI 兼容请求，支持 Responses、images 和 chat 接口降级，将结果图片上传为文件。
- SSE 只先发送“开始执行”提示，终态携带结果和文件；它没有 DeepSearch 形态的稳定多阶段过程协议。
- Java 使用 `ImageGenerationToolOutput(prompt, mode, summary, size, batchCount, sourceImageCount, maskImageCount, usedFallback, fileRefs)` 保存终态。`ImageGenerationToolInvocationProjector` 恢复文件事件和终态工具结果；独立工作台复用同一个图片执行内核，但另有批次持久化和查询模型。

## 对本变更的结论

1. 本项目需要的公共扩展点仍限定为三项：稳定 Rich 过程事实记录、运行中正式 Artifact 登记、Rich Replay Projector Registry。
2. Report token/delta 不应逐条作为 `runtime_event_ledger` 事实持久化。后续 Report 分支应单独定义受限的非耐久 Live delta 或快照合同。
3. 图片候选、参考图/遮罩、批次和工作台查询是图片工具专属投影；Report 文件类型和内容流也是 Report 专属语义。它们不应在本期预设公共 DTO、表或 API。
4. Master 的 `fileRefs` 和直接 URL 文件体系不能照搬。本项目后续工具必须接入既有 Artifact Ledger、受控 metadata/preview/download 内容访问与 Runtime Event 展示边界，且不得向前端暴露 `storageKey` 或 `storageRef`。

## 本项目 DeepSearch 迁移基线

当前闭环的入口是 `DeepSearchTool -> DeepSearchRuntimeFactService -> Python SSE`。迁移前后必须保持下列外部可观察行为：

1. 每次调用先建立同一 `ToolInvocation`，合法的 DeepSearch 阶段事件在该调用内按上游 `eventId` 幂等、按 sequence 连续；重复事件不得生成第二条事实或第二次 Live 消息，冲突/缺口必须受控失败。
2. 过程事实落入 `runtime_event_ledger` 后，才允许发布 `TOOL_PROGRESS`。Live 继续使用既有 `ToolProgressPayload` 及 `presentation.kind + presentationSchemaVersion + presentation.data` 合同，前端不消费原始 Python JSON。
3. `artifact_created` 事件的 Python 描述符必须先经 DeepSearch 协议字段校验，映射为项目正式 `ArtifactRuntimeDescriptor`；同一稳定 `artifactId` 只登记一次 Artifact Ledger 和当前 Run Registry，并在提交后只发布一次 `ARTIFACT_CREATED`。
4. Artifact metadata、hash、MIME、大小、storage 定位和既有可见性/角色语义必须保留；用户读取仍只能经 Artifact Ledger 及受控 metadata、preview、download API，Runtime Event 不能泄露内部存储字段。
5. DeepSearch 仍独占阶段白名单、Python execution ID 一致性、`deep_search_execution` 状态推进、presentation 映射和终态 ReAct observation。工具终态仍需可信 Artifact 引用，且普通 `TOOL_RESULT` 生命周期不改变。
6. History Query 仍将 DeepSearch Progress 按调用内 sequence 插入对应 `TOOL_RESULT` 前，重连/History 的展示语义与 Live 一致；没有匹配 Tool Result 的已提交 Progress 不得丢弃，而应保留并标记回放数据不完整。
7. Projector 必须只恢复 `eventType=deep_search_stage` 的过程事实。未来 Rich Tool 的事实不得被解释成 DeepSearch；无效历史 presentation 继续降级为受控不可用展示。

## 定向回归基线

2026-08-28 在迁移前执行了以下 Maven 定向测试，合计 33 项全部通过：

- `DeepSearchRuntimeFactServiceTest`（4 项）：重复/缺口、稳定事实身份、受控 presentation、Artifact 登记与发布顺序。
- `DeepSearchPresentationMapperTest`（2 项）与 `DeepSearchRichToolSupportTest`（12 项）：协议、展示映射和终态交付/observation 支持。
- `ArtifactRuntimeLedgerTest`（7 项）：Artifact Runtime 的归属、幂等和受控 Ledger 访问事实。
- `RuntimeHistoryQueryServiceTest`（5 项）与 `RuntimeEventSessionRegistryTest`（3 项）：Progress 置于 Tool Result 前、无匹配终态时的数据不完整标记、受控展示降级，以及 Runtime Event 的稳定身份去重。

本期将上述 DeepSearch 旁路测试迁移并补充到三个公共入口；其中真正的“提交后发布”事务行为将以 Spring 事务同步测试验证，不以无事务内存 fixture 的即时发布行为替代。
