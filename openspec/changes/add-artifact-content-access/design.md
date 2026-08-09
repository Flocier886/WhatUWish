## Context

当前运行时已经通过 `ArtifactRuntimeCollector`、`ArtifactRuntimeReferenceResolver`、Artifact Ledger、Runtime Event 和 Replay 将真实 Artifact 的生成、来源和交付候选关联起来。`artifact_read` 仅用于 Agent 在 ReAct 中按需读取受限正文片段，上一版本已删除 Java 通过该工具为用户预览 Artifact 正文的路径。前端当前只显示 Artifact 名称、摘要、MIME 和大小，既不拥有内容访问接口，也不拥有本地存储读取权限。

现有 `ArtifactRuntimeReferenceResolver` 可以在领域内部解析 `storageKey` / `storageRef`，但明确不是 Controller、预览或下载 API。它提供可复用的账本可用性判断基础，不能直接向前端暴露其返回对象。未来需要从本地 Artifact storage 迁移到 OSS / S3 / MinIO；文件访问协议不能依赖当前 Python 本地路径、内部存储引用或工具返回的 URL。

利益相关者包括使用调研交付物的最终用户、创建 Artifact 的工具运行时、ReAct 决策链、运行历史回放、未来对象存储与权限治理能力。设计必须保持 ledger、observation/context、Artifact 内容与前端展示投影的职责分离。

## Goals / Non-Goals

**Goals:**

- 为已经登记、可见且可交付的 Artifact 提供统一的 metadata、Markdown 预览和文件下载服务。
- 以稳定 Artifact 身份及其 Run / Session 归属完成访问决策；软删除、不可见、作用域不匹配和物理缺失必须被受控处理。
- 将内容读取隔离在 `ArtifactContentStore` Port 之后，使本地存储与未来对象存储可替换而不改变 API、Replay 或前端展示合同。
- 为 Live 与 History Replay 投影同一种 `ArtifactDeliveryFile`，前端只根据内容形态和受控能力渲染，不根据工具名、URL 字段或动态工具 JSON 猜测。
- 保持 `artifact_read` 的 Agent 决策职责不变，且禁止它成为用户内容访问实现的一部分。

**Non-Goals:**

- 不在本次实现 OSS / S3 / MinIO Adapter、历史文件迁移、短期签名 URL、跨区域备份、配额、保留期或物理清理调度。
- 不在本次实现 PDF、Office、表格、图片、音视频等复杂 Renderer；第一批仅支持 Markdown 受控预览和所有可访问文件的下载。
- 不重构所有普通 Tool / Rich Tool 的运行过程 UI，也不改变 `runtime_event_ledger`、`tool_invocation_ledger` 或 Artifact Ledger 的权威职责。
- 不伪造现有系统尚不具备的多租户身份认证。访问授权 Port 必须预留主体与作用域，但首个实现仅按可信单用户部署假设执行 Run / Session 归属和 Artifact 可用性检查。

## Decisions

### 1. 以 Artifact Content Access Service 作为唯一的用户内容入口

新增独立的 application/domain 服务，负责将请求的 `runId + artifactId` 和当前访问主体转换为受控访问决定。该服务依赖 Artifact Ledger 查询、访问授权 Port 与内容存储 Port；HTTP Controller 只负责 HTTP 适配、输入校验和流式响应。

```text
Frontend
  -> Artifact Content HTTP API
  -> ArtifactContentAccessService
       -> Artifact ledger / runtime reference lookup
       -> ArtifactAccessAuthorizer
       -> ArtifactContentStore
  -> stream / preview response
```

选择 Run 内 Artifact 身份而非裸存储引用：一个文件请求必须绑定 `runId` 与 `artifactId`，服务再确认 Artifact 真实归属于该 Run。`artifactKey`、`storageKey`、`storageRef`、本地路径及对象 key 均只允许存在于领域和基础设施内部。

替代方案是让 Controller 直接读取 `ArtifactRuntimeReferenceResolver` 并访问本地文件。该方案会把 Controller 绑定到本地路径和当前存储协议，且无法复用授权、失败分类与对象存储实现，因此拒绝。

### 2. 将内容存储抽象为 Port，并限制 Locator 的传播范围

新增 `ArtifactContentStore` Port，例如提供内容元数据探测、受限预览读取和下载流打开能力。Port 的输入是仅由 Access Service 在访问决策完成后构造的内部 `ArtifactContentLocator`；它可以包含 `storageKey` / `storageRef`，但这些字段不属于 API DTO、Runtime Event、Replay DTO 或前端状态。

首个 `LocalArtifactContentStore` Adapter 只允许在配置的 Artifact 根目录内读取，并验证规范化后的解析路径仍位于该根目录。它必须将缺失、不可读、大小超限和不支持的预览格式转换为存储层结果，不能抛出包含物理路径的异常。

未来 `ObjectStorageArtifactContentStore` 复用同一 Port。它可选择后端流式转发或在授权通过后生成短期访问票据；无论实现如何变化，HTTP 路由、前端 DTO 和 Runtime / Replay 投影保持不变。

### 3. 访问决策与存储读取分离，并为真实授权预留 Port

`ArtifactContentAccessService` 按固定顺序执行：

1. 根据 `runId + artifactId` 读取 Artifact Ledger 记录；
2. 校验记录存在、`deleted != true`、`visibility = visible`、角色为可交付 output，且不属于伪 Artifact / 内联摘要；
3. 校验 Run / Session 归属和 `ArtifactAccessAuthorizer` 的决策；
4. 为 metadata、preview 或 download 动作判断格式支持、文件存在性和大小预算；
5. 仅在通过后向 Store 提供内部 Locator。

当前 Authorizer 以可信单用户运行模型实现，但其接口必须显式接收 `ArtifactAccessSubject` 和 Run / Session 作用域。这样未来加入用户、项目或租户权限时只替换授权实现，而不穿透文件服务。

替代方案是将 sessionId 放在前端 URL 中并据此视作授权。该方案只能提供关联校验，不能证明调用者身份，因此不得被描述为多用户安全授权。

### 4. 预览、下载与交付元数据使用不同响应语义

新增独立 HTTP 资源：

- `GET /api/v1/artifacts/runs/{runId}/{artifactId}`：返回受控交付元数据、`accessState`、`previewSupported` 和 `downloadSupported`，不返回正文和 URL。
- `GET /api/v1/artifacts/runs/{runId}/{artifactId}/preview`：仅在 Markdown 且在预览字节预算内时返回 `text/plain; charset=utf-8` 的内容；前端使用既有安全 Markdown 渲染器展示。
- `GET /api/v1/artifacts/runs/{runId}/{artifactId}/download`：经相同访问决策后流式返回文件，并设置安全的 `Content-Type` 与 `Content-Disposition: attachment`。

Preview 使用纯文本响应而不是在服务端将 Markdown 转 HTML，避免文件服务承担富文本渲染、安全策略和前端样式职责。下载与预览不生成或持久化 `downloadUrl` / `previewUrl`；未来签名 URL 也只属于一次访问动作的基础设施实现，不进入账本或 Replay。

### 5. 交付展示只投影能力，不投影内容位置

扩展现有 `ArtifactReference` / 最终 `fileList` 的前端投影为统一的 `ArtifactDeliveryFile`。它至少包括 `artifactId`、所属 `runId`、名称、类型、MIME、大小、摘要、来源阶段、`accessState`、`previewSupported` 与 `downloadSupported`。Live `ARTIFACT_CREATED` 与 History Replay 必须由同一 mapper / projector 得到等价结构。

前端根据 MIME 与后端能力显示 Markdown 预览、下载或不可用状态。工具专属 `presentation.kind` 只能关联 `artifactId`，不得携带下载 URL、正文、存储引用或以工具名决定文件读取方式。

这比 `master` 的 `ToolFileRef` 直接把 `ossUrl` / `domainUrl` / `previewUrl` 交给前端更适合本项目：工具来源差异止于 Artifact declaration 和专属业务投影，用户内容访问始终通过一个后端服务完成。

## Risks / Trade-offs

- [当前 Artifact storage 的实际路径、命名和 Python 读写协议可能与账本记录不完全一致] → 实现前先用真实 DeepSearch 产物审计 storageKey / storageRef 的解析规则；Local Adapter 必须有集成测试和受控缺失状态。
- [现有系统缺少用户身份与多租户上下文] → 明确首期是可信单用户部署边界，不把 Run / Session 参数误称为完整授权；通过 Authorizer Port 防止将来重写 Access Service。
- [后端代理下载在大文件和高并发时会增加带宽压力] → 本期采用流式读取、无全文缓冲与大小限制；对象存储阶段再评估签名下载或 CDN，不变更公共合同。
- [Markdown 文件可能含不可信 HTML 或超大内容] → preview 限制 MIME 与最大字节数，返回纯文本，前端继续使用 SafeMarkdown；超限时提供下载而非前端渲染。
- [Artifact ID 在不同调用中可能不是全局唯一] → 文件 API 始终以 `runId + artifactId` 解析并验证归属；内部可使用现有 artifactKey 进行精确查询，禁止按文件名合并。
- [旧字段 `downloadUrl` / `previewUrl` 仍可能存在于账本或兼容数据] → 新服务与新 DTO 不读取、不下发这些字段；后续通过单独迁移处理历史兼容。

## Migration Plan

1. 审计当前 Local Artifact storage 与 DeepSearch descriptor，确认内部 Locator 构造规则和配置根目录。
2. 先加入 Domain Port、Access Service、受控 DTO 与 Local Adapter，保持现有 `artifact_read`、Runtime Event 和 Replay 行为不变。
3. 新增文件 API 与前端交付卡片；旧的关联 Artifact 展示在新交付模型可用后迁移，任何无访问能力的 Artifact 显示受控状态。
4. 用真实 DeepSearch Run 验收“生成 -> Live 交付 -> Markdown 预览 / 下载 -> History Replay -> 软删除不可访问”。
5. 出现严重问题时，关闭前端预览/下载入口或回滚该独立变更；Artifact 账本、工具运行和 Replay 事实不被修改，现有 Artifact 不被删除。

## Open Questions

- Python 本地 Artifact storage 的权威根目录、目录分片规则以及 Java 运行进程可读取方式是什么，是否需要通过受控本地共享目录或轻量内容网关访问？
- 当前 HTTP 请求是否已具备可复用的主体 / visitor 上下文；若没有，`ArtifactAccessSubject` 的首期可信实现应放在 trigger 还是 application 适配层？
- `artifactId` 与 Run 范围的实际唯一性约束是什么；若存在同 Run 重复值，是否需要在 DTO 中改用不暴露存储信息的 `deliveryId`？
- Markdown 预览的首期最大字节数、允许的 MIME 白名单和浏览器下载文件名策略应采用哪些配置默认值？
