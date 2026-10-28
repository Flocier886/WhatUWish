## Why

当前聊天附件入口只是占位，用户文件不能作为一次 Agent 任务的受控输入。新版 master 已有上传、会话文件、Run 输入登记、工作区物化和 Agent 文件工具的完整路径；本项目已有 Artifact 存储与 Ledger，应以该路径为主要搬运对象，补齐真正可用的文件工作台，而非补一个上传接口。

## What Changes

- 增加会话级用户文件生命周期：Run 前上传、后端归属与元数据登记、列出、选择、移除、受控预览和下载；失败与重试有明确状态。
- 聊天发送只引用已上传文件的稳定身份。服务端按会话重新解析并校验，再将本轮选中的文件与新建 Run 关联为输入事实；一个会话文件可在多个 Run 中复用，不改写原始上传记录。
- 按 master 的会话工作区和 workspace 工具主链，让 Agent 看到有界文件清单，并能安全地列出、定位、读取、搜索和在授权区域写入文件；输入文件的二进制物化与工作区生成文件的回收纳入同一文件链。
- 将附件队列、进度、失败重试、发送禁用、会话文件列表及历史输入引用接到本项目任务工作台和 Live/Replay 投影，区分用户输入与 Agent 交付产物。
- 保留本项目由后端持有的 Artifact locator、访问授权和版本化预览合同。对 master 的 URL 和文件名寻址、客户端提交源 URL、覆盖同名文件等做显式安全适配；其余适用的代码、参数、完整 Prompt 和行为优先搬运。

本变更不承担第二包的 docread/dataprep 深度解析、第三包的 code_interpreter，以及多 Agent/Plan Mode 的迁移。第一包完成条件仍是用户上传、Agent 定位与读取、文件产出和历史可查的真实闭环。

## Capabilities

### New Capabilities

- conversation-file-lifecycle：会话文件的预运行上传、稳定身份、归属、列表、移除和受控内容访问。
- agent-file-input：发送时选择文件、Run 输入关联、Agent 可见清单、执行与回放中的输入事实。
- session-workspace-files：会话工作区物化、受控文件工具、生成文件登记与文件交付。

### Modified Capabilities

无；当前主规格目录没有需要修改的同名能力。对已有 Artifact/Runtime 合同的兼容要求写入上述新能力规格。

## Impact

- 前端：任务输入、附件上传队列、会话文件区、Runtime 数据源及历史回放。
- Java：会话文件应用服务与 API、Agent 请求/命令/上下文、Ledger 输入关联、工作区工具、Artifact 内容访问投影。
- 存储：复用既有 Local/S3 Artifact 内容层，补齐会话文件元数据与 Run 选择关系；数据库迁移、部署配置及清理语义需明确。
- 参考：完整新版 master 的 AgentFileController、ConversationFileApplicationService、ReactorFileGateway、FileInfo/FileInfoOp、GptQueryRequestMapper、ExecutionLedgerRunSupport、WorkspaceSessionFileMaterializer、WorkspaceService/PathGuard、workspace_*、GeneralInput 附件队列和 agentRequest；逐项记录搬运与适配差异。
