## ADDED Requirements

### Requirement: Python Artifact 生产必须复用统一存储 Port
Python Runtime SHALL 提供正式 Artifact 存储 Port，统一承载文本、字节和文件持久化以及受控读取。DeepSearch、`artifact_save`、`file_write`、`web_fetch` 和 skill 生成文件 MUST 通过该 Port 获取 `artifactId`、`storageType`、`storageKey`、大小、MIME 和 SHA-256，不得在工具实现中写死具体 Backend 或存储类型。

#### Scenario: DeepSearch 在对象存储模式生成证据包
- **WHEN** Python Runtime 配置为 S3-compatible Backend 且 DeepSearch 完成正式 Markdown 产物
- **THEN** 证据包通过统一 Port 上传，工具只在上传与完整性检查成功后返回对象存储 Artifact descriptor

#### Scenario: 普通工具继续使用本地模式
- **WHEN** Python Runtime 配置为 Local Backend
- **THEN** 现有工具通过同一 Port 写入本地存储并返回本地 `storageType`，无需包含对象存储条件分支

### Requirement: 对象写入失败不得产生虚假的成功 Artifact
S3-compatible Backend SHALL 在上传前确定 artifactId 与稳定 key，并在上传后取得对象大小等可验证事实。上传、重试或验证失败时，工具 MUST 返回受控存储失败，且不得声明成功 Artifact、成功终态或可用 capability。

#### Scenario: MinIO 在上传过程中不可达
- **WHEN** Python 上传 Artifact 时 MinIO 连接失败或请求超时
- **THEN** 当前工具返回受控失败，Java 不会收到可登记为可交付的成功 Artifact descriptor

#### Scenario: 上传响应与预期大小不一致
- **WHEN** 上传后的对象检查结果与待写入内容大小不一致
- **THEN** Backend 将本次持久化视为失败并保留可诊断但不含凭证的内部错误，不发布 Artifact

#### Scenario: 同一持久化操作发生安全重试
- **WHEN** 客户端因可重试网络错误对同一 artifactId 和 object key 重试上传
- **THEN** 重试写入同一目标并返回唯一 Artifact 身份，不额外制造重复 Ledger Artifact

### Requirement: Java 对象存储 Adapter 必须提供受控检查、预览与流式下载
Java Infrastructure SHALL 实现 S3-compatible `ArtifactContentStore` Adapter。`inspect` MUST 使用对象元数据检查，`readPreview` MUST 遵守调用方字节预算并拒绝超限内容，`openDownload` MUST 返回可关闭的流而不是一次性把完整对象载入内存。

#### Scenario: 读取受支持的 Markdown 预览
- **WHEN** 文件服务请求一个大小在 `ArtifactPreviewPolicy` 预算内的 `markdown/v1` MinIO Artifact
- **THEN** Java 先检查对象实际大小，再读取受控字节并沿用现有 UTF-8 preview 合同

#### Scenario: 流式下载较大对象
- **WHEN** 用户通过现有 download API 下载一个不可在线预览但允许下载的对象
- **THEN** Java 从 MinIO 打开流并向 HTTP 响应传输，过程中不构造完整对象字节数组或持久下载 URL

#### Scenario: 对象在投影后被物理删除
- **WHEN** 文件卡曾声明可访问但用户动作时对象已不存在
- **THEN** Adapter 返回受控不可用，metadata、preview 和 download 不恢复旧正文或历史缓存

### Requirement: Local 与 S3-compatible Backend 必须可由环境配置明确选择
Java 与 Python SHALL 通过受控环境配置选择存储模式、endpoint、bucket、region、path-style 和凭证。Local MUST 继续作为无对象存储配置时的开发兼容模式；S3-compatible 模式缺少必要配置时 MUST 启动失败或明确禁用，不得静默写回本地导致双端存储不一致。

#### Scenario: 开发环境未启用对象存储
- **WHEN** 存储模式明确配置为 Local 或未提供对象存储启用配置
- **THEN** Java 与 Python 保持共享本地存储行为，MinIO 不成为普通本地测试的强制依赖

#### Scenario: S3-compatible 模式缺少 bucket
- **WHEN** 存储模式配置为 S3-compatible 但 bucket、endpoint 或凭证缺失
- **THEN** 对象存储 Backend 不可进入可用状态，并输出不包含 secret 的明确配置错误

#### Scenario: 使用用户虚拟机 MinIO 验收
- **WHEN** 集成环境配置 endpoint `http://192.168.100.128:9000`、私有 bucket `ai-agent-artifacts` 和有效本地凭证
- **THEN** Java 与 Python 通过 path-style S3 API 完成真实跨进程写入、检查、预览与下载

### Requirement: Agent 决策读取必须保持独立且支持对象存储
`artifact_read` SHALL 继续只服务 Agent/ReAct 决策，通过 Python 存储 Port 按 `storageKey` 或 `artifactId` 分段读取受控 UTF-8 内容。它 MUST 不调用用户 File Service，不向前端提供正文，也不得通过 bucket 全量扫描解析 Artifact。

#### Scenario: Agent 使用 storageKey 继续读取对象
- **WHEN** observation 向 Agent 提供了对象存储 Artifact 的内部 `storageKey`
- **THEN** `artifact_read` 通过配置的 Backend 分段读取并返回支持下一步决策的正文与分页信息

#### Scenario: 前端打开同一 Artifact
- **WHEN** 用户从文件卡打开该 Artifact
- **THEN** 前端仍通过 Java File Service 请求正文，不调用 Python `artifact_read` 或对象存储 endpoint

### Requirement: 本阶段不得发布持久对象 URL
用户预览和下载 SHALL 继续由 Java File Service 代理。S3-compatible Backend MUST 不生成或持久化长期预签名 URL，前端 MUST 不直接访问 MinIO；未来若需要短期签名 URL，必须作为独立、动作时授权的基础设施变更。

#### Scenario: 用户下载 MinIO Artifact
- **WHEN** 用户点击现有文件卡下载入口
- **THEN** 浏览器请求 Java download API，Java 完成授权后流式读取 MinIO，对外合同中不出现对象 URL
