## 1. 固定 master 搬运基线与项目接入点

- [x] 1.1 记录新版 master 当前版本、README 文件/工作区能力描述，沿 AgentFileController、ConversationFileApplicationService、ReactorFileGateway、Python file_manage/FileInfo、前端上传队列与 Run/Workspace 主链逐段核对真实参数、错误语义和已有测试；形成逐项“直接搬用/安全适配/暂缓”映射，不以重写代替可搬用实现。
- [x] 1.2 审计本项目 Session/Ledger/Artifact 表约束、ArtifactContentWriter Local/S3 的大小与流式能力、RuntimeEventController、执行策略、AgentContext、Runtime Event/Replay 和 Skill 文件工具注册；确定 Run-file 关联的最小持久化方案与无冲突工具集合，并更新设计中的待定细节。
- [x] 1.3 核对 master 文件服务、workspace_* 的配置参数、完整工具描述/Prompt 和相关测试；将拟复用参数及必要安全差异固定在实施记录中，不能只搬工具名称。

## 2. 文件会话与内容基础

- [x] 2.1 增加会话文件元数据/状态和必要索引迁移，定义稳定 fileId、会话归属、不可变内容 locator、大小/摘要、READY/不可用/移除状态；验证同名并存与不依赖预先存在的 Run。
- [x] 2.2 接入服务端文件会话签发与授权校验，覆盖上传、列举、内容、移除及选用；为现有前端 session 创建/恢复设计安全迁移路径，旧纯文本会话保留兼容而不自动获得文件权限。
- [x] 2.3 参考 master 的 AgentFileController/ConversationFileApplicationService 和 Python file_manage 行为实现上传应用服务/API；复用本项目 Local/S3 Artifact Content Port，设置可配置限制、净化显示名、摘要/字节校验及失败补偿；若 byte[] 不能满足确定的上限，则增加有界流式写入及双存储实现。
- [x] 2.4 实现会话文件列表、状态、软移除及受控元数据/预览/流式下载；为 input 建立独立授权策略，复用现有 preview.kind/schemaVersion 及 Reader，不直接放宽仅 visible output 的内容接口。
- [x] 2.5 以定向测试验证空文件、超限、同名不同内容、上传中断/元数据失败、跨会话拒绝、旧会话行为、删除后不可选及 Local/S3 原始字节一致性。

## 3. 前端附件工作台与 Run 输入

- [x] 3.1 搬用并适配 master 的 useAttachmentUploads、uploadQueue、UploadAttachmentChip、agentFile 和 agentRequest 队列/重试/映射逻辑，接入 TaskComposer 与 RuntimeDataSource；展示进度、错误、重新选择、会话已有文件，并只发送 READY fileId；上传中禁发且失败保留草稿。
- [x] 3.2 扩展 AutoAgentRequestDTO、AgentExecuteCommand 和发送入口，仅接受有序 fileId；后端重新解析会话授权、归属、状态、重复项，固定本轮快照，拒绝跨会话和伪造字段，保持原纯文本运行入口。
- [x] 3.3 参考 master ExecutionLedgerRunSupport 的 createRun 后登记输入顺序，将本轮 fileId/Run/Artifact 对应写入现有 Ledger，处理重试幂等、历史文件已移除和存储失败；不覆盖会话上传事实。
- [x] 3.4 参考 master PrepareAgentContextNode、BaseAgent/FileUtil 将可信文件清单接 AgentContext 与当前轮用户消息；清单携带实际可用相对路径，不泄露 locator、凭据或宿主绝对路径，并在物化失败时明确反映不可用。
- [x] 3.5 定向测试重复发送同一 fileId、同名多文件顺序、跨会话/移除/未就绪拒绝、输入 Ledger 幂等，以及模型可见清单与实际文件对应。

## 4. master 工作区工具及产物回收

- [x] 4.1 以 master WorkspaceService/RuntimeOptions/Paths/PathGuard 和本项目现有 Skill Runtime 为依据接入 Run 隔离工作区，确认可读/可写根、配置上限与生命周期；补齐符号链接逃逸及不可变输入保护测试。
- [x] 4.2 搬用并适配 WorkspaceSessionFileMaterializer：从本项目内部 Content Port 按原始二进制读取，安全去重命名且保留 fileId→相对路径映射；空内容、超限、缺失或失败不得静默标为已就绪。
- [x] 4.3 搬用并适配 master WorkspaceList/Glob/Grep/Read/TextReader/ReadStateStore、Write/Edit 工具及其有用 observation、截断/续读、错误语义与完整工具描述；审计 Skill 同义工具，确保 Agent 能准确发现和选择而不重复注册混淆工具。
- [x] 4.4 搬用并适配 WorkspaceFileRegistration，把 Agent 显式登记的生成文件写入既有 Artifact 存储、Ledger 与交付投影；拒绝越界、超限及不存在的文件，临时文件不自动交付。
- [x] 4.5 验证文本 list/glob/grep/read 和写入/登记、PDF/图片/表格的二进制保真、同名输入不覆盖、父目录及符号链接逃逸拦截、Run 成功/失败/中断后工作区清理。

## 5. 展示、真实闭环与阶段交接

- [x] 5.1 将本轮输入文件的安全元数据及可访问状态接入后端 Live、终态和 History Replay 投影，区分 input/output；前端会话文件区与历史输入引用只消费受控 Runtime/Content API，检查旧历史入口不会泄露新增文件访问权。
- [x] 5.2 按既有 Reader 合同展示可安全内联的输入/输出类型与下载状态；核验软移除、内容缺失和不可预览二进制降级，避免把“必须点击预览”当作所有文件的固定交互。
- [x] 5.3 运行 Java/Python/前端定向回归及必要构建；用真实文本和二进制文件走“上传→本轮选择→Run 输入事实→Agent 定位/读取/搜索→生成登记→安全交付→刷新后 Replay”，同时覆盖跨会话拒绝、失败重试和 Local/S3 场景。
- [x] 5.4 按项目交接约定分别记录已验证完成事实、属于首包但尚未完成及条件、阶段外问题、已修复中间故障；列出 master 实际搬运与安全适配差异，待用户审核和验收，不自行提交、推送、归档或启动后续能力包。
