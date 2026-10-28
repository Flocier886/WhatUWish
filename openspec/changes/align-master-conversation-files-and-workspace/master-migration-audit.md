# 第一包 master 搬运审计

审计于 2026-10-24 对照本地完整新版 D:/JavaStudy/ai-agent-master-02/ai-agent-master。该参考目录没有 .git 元数据，不能声称有 commit 哈希；实现前后如参考目录变化，应重新比较对应源码。README 的 workspace_*、文件预览/文件服务和共享工作区介绍是目标产品效果，具体合同以下列源码为准。

| 链路 | master 真实落点与可直接搬用部分 | 本项目接线及差异 |
| --- | --- | --- |
| 上传入口 | AgentFileController：multipart 的 sessionId/file，空值拒绝，userId 取请求上下文；ConversationFileApplicationService 先查会话授权再走 Port。 | 沿用 Controller → 应用服务 → 内容 Port 分层；本项目无登录，需单独的文件会话凭据。旧纯文本会话不得因知道 sessionId 自动获文件权。 |
| 文件服务 | ReactorFileGateway 将 InputStream 以 8 KiB 缓冲、60s 连接/300s 总超时转发 Python；file_manage.py 的 upload_file_data 对二进制保存并返回 URL；FileInfoOp 按 requestId(scope)+文件名派生 file_id，同名覆盖。 | 现有 Local/S3 Artifact Store 已是权威字节层，不增 Java→Python 网关或 SQLite；搬运错误、二进制保真和 metadata 语义。改成 UUID fileId，允许同名并存，浏览器不收 URL/locator。 |
| 前端队列 | uploadQueue.ts 有 pending/uploading/success/error 纯状态转移；useAttachmentUploads.ts 按 session 切换清空、并行上传、重试取最新 File；agentFile.ts 与 agentRequest.ts 把成功附件映射 sessionFiles。 | 直接搬队列/重试/切换语义；成功项只存 fileId，发送时只交 fileId；在 TaskComposer/RuntimeDataSource 接线。 |
| Run 关联 | ExecutionLedgerRunSupport.initializeRun 先 createRun 再 recordInputArtifacts；FileUtil 把可用文件放入本轮用户消息。 | 本项目 RuntimeEventController 先生成 runId/requestId，ReactAgentWorkflowExecuteStrategy.recordRunStarted 真正写账；在其后登记 input Artifact，idempotencyKey 由 runId+fileId 决定。只给 Agent 经验证的相对路径和可读状态。 |
| 工作区 | WorkspaceRuntimeOptions 默认关闭，maxReadChars=12000、maxListEntries=200、maxGlobResults=100、maxGrepMatches=100、maxWriteChars=200000；WorkspaceSessionFileMaterializer 对二进制最大 32 MiB；WorkspaceService/PathGuard 与 List/Glob/Grep/Read/Write/Edit/TextReader/ReadStateStore 提供文件操作。 | 尽量复用参数、工具描述、截断/续读与 observation；每个 Run 隔离，不按 Session 共用可写根；强化 symlink、输入文件只读与失败可见。Skill 工具目前仅面向 skill 包，workspace 工具须独立注册，避免把 skill_write_tool 暴露给主 Agent。 |
| 文件交付 | WorkspaceFileRegistration 把本地路径登记到 Python 文件服务，并发 file 事件；它在异常时仅记录日志。 | 接现有 ArtifactRuntime/Content Port 和后端拥有的 Runtime Event；生成文件显式登记，错误须返回可操作 observation，不能静默成功。会话 ZIP Controller 暂缓。 |

## 项目持久化与授权审计结论

- ArtifactLedgerEntity 与 MyBatis mapper 已有 runId、sessionId、artifactRole、sourceType/sourceId、storageKey、fileHash、metadataJson、idempotencyKey。选择每轮一条 input Artifact，sourceId=fileId、idempotencyKey=runId+fileId，内容 locator 指向不变字节；上传事实单独持久化在会话文件表。同一 fileId 可被多个 Run 引用，不用新增 Run-file 联结表。实现前应核验部署库的唯一索引是否覆盖 idempotencyKey；代码仍须先查重。
- 当前 ArtifactContentWriter/RoutingArtifactContentWriter、Local/S3 backend 都以 byte[] 写入；ContentStore 的下载已是 InputStream。首版上传应将单文件限额控制在 master 32 MiB 物化上限以内，并对 Java 堆内存作并发预算；如果实测预算不能满足，先扩展两个 backend 的流式写 Port 后再放宽限额，不以无界 byte[] 接受上传。
- RuntimeEventController 用 UUID 创建 runId/requestId 后异步 dispatch；AutoAgentRequestDTO/AgentExecuteCommand 无文件字段。ReactAgentWorkflowExecuteStrategy 在工作流前 recordRunStarted；AgentContext 可增本轮文件快照，不能由前端直接填 locator。Output Content Access 当前只接 visible/output，输入文件须独立授权 API。
- 前端 RuntimeEventApiDataSource.createSession 当前只在本地生成 UUID，不在服务端建文件会话；RuntimeProvider 的会话列表/历史按 sessionId。新文件会话需要服务端签发随机 token 并只存 hash；前端按 sessionId 在 sessionStorage 保存 token。旧会话继续纯文本，附件 UI 引导新建受控会话。历史的公开安全字段可读，但输入正文与可下载能力需要相同凭据。
- 当前 SkillRead/List/Glob/Grep 有固定 skillName 与 skill 包路径；SkillWrite/Edit 仅复盘工具。workspace_* 应独立绑定 Run 工作区，工具名/参数沿 master，避免复用 Skill 工具导致技能库越权。ReActPromptTemplateRenderer 的 Skill 指引保持，另加简洁 workspace 指引。

## Prompt 与验证基线

master WorkspaceReadTool 的说明包括文本 start_line/line_count、图片多模态读取和“不要用 shell cat/head”；Write/Edit 要求只在工作区、先读后编辑；FileUtil 提示可用 workspace_list/workspace_read 或按类型调用 docread。首包只搬已实现的文本工作区语义；图片二进制可存取，但多模态模型观察及 docread 属后续能力，工具描述必须据实适配，不能复制不存在的效果。默认截断与结果上限尽量遵守 master 参数。

现有 master 测试入口包括 uploadQueue.test.ts、FileUtilAvailableFilesBlockTest、WorkspaceSessionFileMaterializerTest、WorkspaceReadToolRelativePathTest、reactor-tool/tests/test_file_table_op.py。移植测试重点是同名不覆盖、fileId 授权、字节保真、越界/符号链接、Run input 幂等、模型实际见到的路径和内容。由于 master 目录无版本号，实施交接需要列出具体被复制/适配的文件与差异。
