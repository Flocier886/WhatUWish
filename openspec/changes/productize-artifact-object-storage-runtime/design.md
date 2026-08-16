## Context

前两个小阶段已经建立后端拥有的 Artifact Content Access API、统一交付投影、`markdown/v1` preview descriptor、前端 Gateway、Renderer Registry 与独立 Reader。用户访问始终通过 `runId + artifactId`，`storageKey`、`storageRef`、本地路径和正文不会进入 Runtime Event、Replay 或长期前端状态。

物理内容链路仍是单机模型：Python `app/runtime/artifact_storage.py` 直接写入 `AI_AGENT_ARTIFACT_STORAGE_DIR`，Java `LocalArtifactContentStore` 从同一根目录读取。`ArtifactContentStore` 当前只有 inspect、preview 和 download 三个读取操作；Python 才是真正的 Artifact 生产端。`ArtifactContentLocator` 只有 `storageKey + storageRef`，`LocalArtifactContentStore` 通过 `preferredKey()` 将二者解释为相对路径。工具实现还分别写死 `local_artifact_storage`，而 `artifact_read` 的 artifactId fallback 依赖本地 `rglob`。

用户已经在 `192.168.100.128` Linux 虚拟机中运行 MinIO，API endpoint 为 `http://192.168.100.128:9000`，私有 bucket 为 `ai-agent-artifacts`，Windows 健康检查返回 200。MinIO 属于用户维护的外部开发基础设施，本 change 不在 Windows 安装中间件、不把容器编排写入应用运行时，也不把本地凭证提交到仓库。

隔壁 master 的通用 FileTool 通过 Python HTTP 文件服务把 `ossUrl/domainUrl` 传播给调用方，底层目前仍主要保存本地 `file_path`；MRAG 另有孤立的 boto3 S3 helper。这里参考其“统一文件来源”的职责思想，但不复制持久 URL 穿透、工具专属存储逻辑或长周期预签名 URL。

## Goals / Non-Goals

**Goals:**

- 让 Python Artifact 生产端可在 Local 与 S3-compatible Backend 之间明确切换。
- 让 Java 文件服务按每条 Ledger 的 `storageType` 同时读取旧本地和新对象存储 Artifact。
- 固定版本化、可由 artifactId 直接派生且不包含文件名/运行路径的 object key。
- 保持 `artifact_read` 的 Agent 决策职责并移除对象存储下的 bucket 递归扫描需求。
- 保持现有 metadata、preview、download、Live、final、Replay、Renderer 和 Reader 合同不变。
- 提供显式 dry-run/migrate/rollback 能力，在验证目标完整后才切换 Ledger locator，且默认保留本地源文件。
- 通过用户虚拟机 MinIO 完成真实 DeepSearch 与历史迁移验收，确认 Java/Python 不再依赖共享 Windows 目录。

**Non-Goals:**

- 不实现多租户、项目权限、独立应用账号管理、配额、审计平台或加密治理。
- 不实现自动生命周期、物理清理调度、归档、备份或 MinIO 集群运维。
- 不实现浏览器直传、CDN、大文件分片上传或断点续传产品流程。
- 不发布长期/持久预签名 URL，前端不直连 MinIO。
- 不增加 JSON、图片、PDF、Office、表格或音视频 Renderer。
- 不修改 `artifact_read` 为用户预览工具，也不把 Java File Service 反向用于 Agent 决策读取。
- 不在实现与测试完成后自动创建提交或推送远端；必须等待用户审查确认。

## Decisions

### 1. 生产写入与用户读取使用两个方向明确的 Port

Python 新增 `ArtifactStorageBackend`（名称可按现有模块风格调整），正式操作包括：

```text
persist_text / persist_bytes / persist_file
inspect
read_range 或等价受控读取
resolve_key(artifactId)
```

现有模块级 `persist_*` 函数暂时保留为薄 facade，避免所有工具调用点同时理解配置与 Backend；facade 只负责选择当前写入 Backend、分配 artifactId 和返回统一 `StoredArtifact`。`StoredArtifact` 增加 `storage_type`，工具必须从返回值构造 descriptor，不再写死 `local_artifact_storage`。

Java 继续以 `ArtifactContentStore` 作为领域读取 Port。新增一个路由实现作为 `ArtifactContentAccessService` 的唯一注入对象，具体 Local/S3 Adapter 实现内部 Backend SPI；避免让多个同类型 Spring Bean 产生歧义，也避免领域服务自行选择基础设施。

```text
ArtifactContentAccessService
  -> RoutingArtifactContentStore implements ArtifactContentStore
       -> LocalArtifactContentStoreBackend
       -> S3ArtifactContentStoreBackend
```

替代方案是让 Java 成为唯一上传服务，Python 将每个 Artifact 通过 HTTP 上传给 Java。它能集中凭证，但会把 Python 工具成功强绑定 Java HTTP 可用性、增加大文件中转和新的写入 API，本阶段不采用。

### 2. locator 显式携带 storageType，路由只做精确匹配

`ArtifactContentLocator` 扩展为普通 Java 类字段：

```text
storageType
storageKey
storageRef
```

不使用 Java `record`。路由支持至少两个正式类型：

```text
local_artifact_storage
s3_object_storage
```

`inline_summary` 继续由交付规则排除。未知、空白或未启用的 storageType 返回 `ARTIFACT_UNAVAILABLE`；不得回退到本地、对象存储或 URL 探测。Local Backend 仍执行根目录约束与路径穿越防护，S3 Backend 只使用 storageKey，不读取 storageRef 作为 URL。

Java 在对象存储写入模式下仍同时注册 Local Backend，因为“新 Artifact 写到哪里”和“某条历史 Artifact 从哪里读”是两个不同问题，不能由一个全局 Bean 开关互斥。

### 3. 新对象 key 固定为 artifactId-first 的 v1 规则

新 S3 对象 key 采用：

```text
{optionalPrefix}/v1/artifacts/{artifactId}/content
```

`optionalPrefix` 来自受控环境配置，默认可为空或使用项目级固定前缀；它不进入公开合同。artifactId 在上传前分配，逻辑 fileName、MIME、SHA-256 可作为对象 metadata 与 Ledger 元数据保存，但不进入 object key。

该规则允许 Python 在只收到 artifactId 时直接构造新对象 key，不需要 `ListObjects` 或按文件名查找；相同 artifactId 的网络重试定位同一 key。旧本地 key 保持 `session/run/artifactId-fileName`，仅由 Local Backend 兼容读取。

替代方案是继续沿用 session/run/fileName 路径。它可读性更高，但要求 artifactId fallback 遍历前缀、保留跨平台文件名规则并使重命名影响物理身份，因此拒绝。

### 4. Python 使用 active write Backend，读取按显式 storageType 路由

Python 配置 `AI_AGENT_ARTIFACT_STORAGE_TYPE` 决定新产物写入类型。Local 是默认值，S3 模式缺少 endpoint、bucket 或凭证时初始化失败，不静默回退本地。

Python 读取侧同时可持有 Local 与 S3 Backend。`artifact_read` 增加可选 `storageType` 参数，新的 tool observation 与结构化结果同时提供 storageType；有显式值时精确路由，没有时仅使用当前 active write type 作为向后兼容默认，不在多个 Backend 间逐个探测。

对象存储模式的 artifactId fallback 只派生 v1 key；旧本地 artifactId fallback 仅在明确选择 Local 时保留现有受控扫描。用户文件预览不经过这条链路，仍由 Java 根据 Ledger 的明确 storageType 路由。

### 5. S3-compatible 客户端采用通用协议而非 MinIO 专属领域模型

Python 使用 boto3 S3 client，Java Infrastructure 使用 AWS SDK v2 同步 S3 client或项目依赖审计后确认的等价 S3-compatible 客户端。两端配置共享以下语义：

```text
endpoint
bucket
region
pathStyleAccess
accessKey
secretKey
optionalPrefix
connect/read timeout
```

MinIO 使用 endpoint override 与 path-style access；业务对象、Ledger 与公开 DTO 不出现 `MinioClient`、bucket 或 endpoint。未来 AWS S3/其他 S3-compatible 服务只改变基础设施配置；阿里云 OSS 如需原生 SDK，新增 Backend，不修改领域 Port。

本地个人环境允许 Java/Python 使用用户当前 MinIO 管理凭证完成验收，但代码与文档只读取环境变量，不把值写入 `application-dev.yml`、测试资源、日志或 OpenSpec。

### 6. 对象上传先生成完整事实，再发布 Artifact descriptor

S3 Backend 的运行时写入顺序为：

```text
分配 artifactId
-> 生成 v1 object key
-> 计算 size / MIME / SHA-256
-> PutObject 或流式 upload_fileobj
-> HeadObject 校验 size 和受控 metadata
-> 返回 StoredArtifact
-> 工具构造成功 descriptor
```

文件上传使用流式文件对象/SDK transfer 能力，避免 `persist_file` 把完整大文件读入 Python 内存。S3 ETag 在 multipart 情况下不是内容 MD5，不作为 Ledger hash；权威 hash 仍是上传前计算的 SHA-256，并作为受控对象 metadata 保存供校验。

上传超时可在同一 artifactId/key 上执行有限 SDK 重试。若最终 Put/Head/size 校验失败，`persist_*` 抛出受控存储异常，工具不得返回成功 Artifact。对象成功但上层工具响应失败可能留下孤儿对象，本阶段记录可诊断 key/hash，物理孤儿清理由未来生命周期治理负责。

### 7. Java preview 先 Head，download 始终流式代理

S3 Java Backend 映射：

```text
inspect      -> HeadObject(contentLength)
readPreview  -> 校验 Head 大小后执行有界 GetObject/Range
openDownload -> GetObject ResponseInputStream
```

`ArtifactContentAccessService` 继续先执行 Ledger/Run/授权决策，再 inspect 并使用 `ArtifactPreviewPolicy` 判断 64 KiB 预算。preview 只对已确认不超限的小对象读取；download 把 SDK 流交给现有 Controller 生命周期关闭，不在堆中构造完整 byte[]。

本阶段不生成 presigned URL。浏览器仍访问 Java File Service，确保软删除、权限与动作时物理检查保持权威。对象不存在、MinIO 不可达和 SDK 拒绝统一映射为不泄露内部信息的 `ArtifactContentStoreException`。

### 8. 配置对写入和读取采用不同启用语义

Python 的 active write type 决定新 Artifact 去向；Java 则依据 Ledger 逐条路由，因此 Java 的 S3 Backend 只需 `enabled + connection properties`，Local Backend 始终存在。

建议环境变量前缀为：

```text
AI_AGENT_ARTIFACT_STORAGE_TYPE
AI_AGENT_ARTIFACT_S3_ENABLED
AI_AGENT_ARTIFACT_S3_ENDPOINT
AI_AGENT_ARTIFACT_S3_BUCKET
AI_AGENT_ARTIFACT_S3_REGION
AI_AGENT_ARTIFACT_S3_PATH_STYLE
AI_AGENT_ARTIFACT_S3_ACCESS_KEY
AI_AGENT_ARTIFACT_S3_SECRET_KEY
AI_AGENT_ARTIFACT_S3_PREFIX
```

Java/Python 对同一变量的默认值和校验必须有合同测试。普通单元测试默认 Local，不连接 MinIO；真实集成测试由显式环境变量启用，未配置时 skip 而不是绑定个人基础设施。

### 9. 迁移由 Java 拥有，写能力与用户读取 Port 分离

Java 已拥有 Artifact Ledger Repository、当前 locator 和两类读取路由，因此迁移编排放在 Java domain/application 边界。新增专用迁移写入 Port，不向 `ArtifactContentStore` 增加普通用户写方法，也不暴露公共 HTTP Controller。

迁移通过显式命令模式或等价受控入口执行，支持：

```text
dry-run
migrate --artifactId / 受控 batch
rollback --artifactId
```

命令入口必须由显式开关和候选范围启用，普通应用启动不运行迁移。候选默认限制为未软删除、visible、output、`local_artifact_storage` 且 locator 完整的 Artifact。

单条迁移顺序：

```text
按 Ledger 解析本地源
-> inspect/open 源并计算 SHA-256
-> 以 v1 key 上传目标
-> Head + 流式 SHA-256 验证目标
-> 使用当前 storageType/key 作为乐观条件更新 Ledger
-> 通过 Routing Store 再次 inspect
-> 输出结果
```

迁移后 `storageKey` 保存新对象 key，`storageType=s3_object_storage`；原本地 key 保存在内部兼容引用 `storageRef`，供显式 rollback 使用。S3 Backend 始终只取 storageKey。回滚验证本地文件存在且 hash 匹配后，将 storageType/key 恢复为本地值。新对象不自动删除，旧本地源也不自动删除。

不新增迁移表：现有 storageRef、fileHash、updatedAt 与条件更新足以支持本阶段单源回滚；迁移命令输出按 Artifact 给出状态。若实现审计发现历史记录的 storageRef 已承载不可覆盖语义，则在编码前更新 design/spec，而不是隐式挪用字段。

### 10. 前端和公开投影保持零生产改动目标

对象存储只改变 Artifact descriptor 进入 Ledger 之前的内部 storageType/key，以及文件服务动作时的 Adapter。以下合同保持不变：

```text
/api/v1/artifacts/{runId}/{artifactId}/metadata
/preview
/download
ArtifactDeliveryFile
ARTIFACT_CREATED
final fileList
History Replay
preview.kind + preview.schemaVersion
ArtifactContentDataSource / Renderer Registry / Reader
```

前端只增加或复用真实 E2E 配置，不增加 MinIO endpoint、bucket、S3 SDK、URL 猜测或厂商状态。安全审计继续对 Live、final、Replay、metadata、错误响应和浏览器状态扫描内部 locator 与正文探针。

## Risks / Trade-offs

- [Java 与 Python S3 配置不一致，导致 Python 上传成功而 Java 读不到] -> 统一环境变量语义，增加配置合同测试，并在真实验收前分别 Head 同一探针对象。
- [新增 Router 后 Spring 出现多 Bean 歧义或递归注入] -> 让 Routing Store 成为领域 Port 的唯一注入实现，具体 Backend 使用独立 SPI 与显式 type map。
- [对象上传成功但工具/账本落库失败产生孤儿对象] -> 使用 artifactId-first key、记录内部失败事实并允许幂等重试；物理孤儿扫描留给后续生命周期治理。
- [S3 ETag 被错误当作文件 hash] -> Ledger 和迁移只使用 SHA-256，不以 ETag 证明内容一致。
- [MinIO 暂时不可达使新 Artifact 无法生成] -> 对象模式 fail closed，不静默写本地；用户可显式把 active write type 切回 Local 后重启服务。
- [双 Backend 增加历史兼容复杂度] -> 所有选择只依据 storageType，Local 永久保持独立测试，未知类型不探测回退。
- [storageRef 保存迁移源与既有语义冲突] -> 实现前审计真实历史数据；如有冲突先修订设计，不覆盖不可恢复信息。
- [迁移目标校验需要完整读取对象，速度较慢] -> 仅显式迁移执行完整 SHA-256，普通用户访问继续使用 Head 和流式读取；批次设置受控上限。
- [个人 MinIO 使用管理员凭证，权限范围较大] -> 仅用于本地验收，凭证只放环境变量；不把该便利假设写成生产权限模型。
- [使用 S3 通用 SDK增加依赖体积] -> 只引入 S3 所需模块，禁止把整个云厂商 BOM 或无关服务带入运行时。

## Migration Plan

1. 在不启用 S3 的情况下完成 Port、Local Backend 重构和全部既有回归，确保 Local 行为等价。
2. 增加 S3 配置与 Java/Python Backend，使用独立探针验证 `192.168.100.128:9000/ai-agent-artifacts` 写入、Head、读取与流式关闭。
3. 以对象存储模式运行新的真实 DeepSearch，验证新 Artifact 从 Python 上传、Java Ledger 登记到前端 Reader/download/Replay 的完整链路。
4. 保持 Local Backend 注册，选择一条未软删除的真实本地 Artifact 执行 dry-run，核对源 key、size、hash 和目标 v1 key。
5. 执行单条 migrate，验证目标完整、Ledger locator 切换、同一公开 API 可访问且 Live/Replay 不泄露 locator。
6. 执行一次 rollback 并验证本地访问恢复，再重新迁移完成最终状态；整个过程不删除源文件和目标对象。
7. 模拟目标对象缺失或 MinIO 不可达，确认 metadata/preview/download 受控失败，旧未迁移 Artifact 仍由 Local Adapter 工作。
8. 完成 Java/Python/前端回归、真实 MinIO E2E、安全审计和 release handoff 后停止，等待用户审查；不提交、不推送。

回滚运行模式时，将 Python active write type 切回 `local_artifact_storage` 并重启；Java 保持双 Backend，可继续读取 Ledger 中已经迁移的对象。若单条迁移验收失败，使用显式 rollback 恢复该条 Ledger 的本地 locator。MinIO 容器和数据卷由用户管理，本 change 不执行删除。

## Open Questions

- 实现前需查询真实 Artifact Ledger，确认历史 `local_artifact_storage` 记录的 `storageRef` 是否均与 `storageKey` 等价；这决定能否直接将 storageRef 作为迁移回滚来源。
- 实现前需记录用户当前 MinIO 健康状态和 Python/Java SDK 兼容结果。MinIO 容器镜像、digest 与运行方式由用户的本地开发环境自行维护，不作为应用实现或阶段验收的阻塞条件。
- 迁移批次的默认上限应根据当前历史 Artifact 数量与总字节数确定；第一轮真实验收只执行单条迁移，不进行无审查的大批量修改。
