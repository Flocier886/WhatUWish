## 1. 现状审计与访问合同冻结

- [x] 1.1 审计 Python DeepSearch Artifact storage 的真实根目录、descriptor 的 `storageKey` / `storageRef` 规则、Java 进程可读取边界和现有清理语义，并记录不会进入前端合同的内部 Locator 规则。
- [x] 1.2 审计 `ArtifactLedgerEntity`、`ArtifactRuntimeReferenceResolver`、Runtime Event / Replay mapper、`AutoAgentExecuteResultEntity.fileList` 与现有 HTTP 主体上下文，确认 `runId + artifactId` 的唯一性和访问主体的首期可信实现。
- [x] 1.3 冻结 Artifact Content HTTP API、`ArtifactDeliveryFile` DTO、`ArtifactAccessState`、预览 MIME 白名单、预览字节预算、下载文件名策略及受控错误码，并补充 API 契约测试样例。

## 2. 领域模型与存储 Port

- [x] 2.1 在 domain 中定义 `ArtifactContentLocator`、`ArtifactContentStore`、内容元数据 / 流结果和受控存储失败类型；确保 Locator 只能在 Access Service 与 Store Adapter 内部传播。
- [x] 2.2 定义 `ArtifactAccessSubject`、Run / Session 访问作用域、`ArtifactAccessAuthorizer` 和访问决定模型；实现可信单用户部署下的基础授权 Adapter，避免将客户端路径参数误认为多租户认证。
- [x] 2.3 实现 `ArtifactContentAccessService`，按账本归属、`deleted`、`visibility`、`artifactRole`、伪 Artifact 排除、授权、预览支持与存储结果的固定顺序完成 metadata、preview、download 决策。
- [x] 2.4 为 Access Service 编写领域测试，覆盖跨 Run Artifact、软删除、internal / intermediate Artifact、伪 Artifact、缺失存储引用、预览不支持和超限状态；断言任何外部结果均不含内部 Locator。

## 3. 本地内容存储 Adapter

- [x] 3.1 在 infrastructure 中实现 `LocalArtifactContentStore`，使用已审计的配置根目录和 Locator 规则定位真实 Artifact 文件。
- [x] 3.2 为 Local Adapter 实现路径规范化与根目录约束、文件不存在 / 不可读分类、预览限额读取和无全文缓冲的下载流读取。
- [x] 3.3 为 Local Adapter 编写集成测试，覆盖正常 Markdown 预览、普通文件下载、路径逃逸、物理缺失、不可读文件和大文件预览限额。

## 4. 后端文件服务 API

- [x] 4.1 在 case / trigger 层接入 Artifact Content Access Service，新增 `GET /api/v1/artifacts/runs/{runId}/{artifactId}`、`/preview` 与 `/download`，保持 Controller 不读取账本存储字段或文件路径。
- [x] 4.2 实现 metadata 响应、纯文本 Markdown preview 响应、attachment 下载响应和统一错误映射；确保响应头、文件名编码和 MIME 均受控。
- [x] 4.3 编写 HTTP 层测试，覆盖可访问 metadata、Markdown preview、下载流、跨 Run 拒绝、软删除、物理缺失、格式不支持与敏感字段不泄露。

## 5. 交付投影与前端消费

- [x] 5.1 在后端定义并接入统一 `ArtifactDeliveryFile` mapper，将现有 Artifact Ledger / 最终 fileList 投影为 `artifactId`、run 归属、受控元数据、访问状态和 capability，不投影正文、URL、内部存储字段。
- [x] 5.2 让 Live `ARTIFACT_CREATED`、最终 Run 交付结果和 History Replay 共用同一交付投影规则，并增加同一 Artifact 在 Live / Replay 中身份和能力一致的回归测试。
- [x] 5.3 更新前端 Runtime 类型和数据源以消费交付文件模型；禁止解析工具名、presentation 原始 JSON、`storageKey`、`storageRef` 或 URL 字段决定文件操作。
- [x] 5.4 将现有 Artifact 引用卡片升级为交付文件卡片，展示名称、类型、大小、来源阶段、访问状态，并提供受控下载动作。
- [x] 5.5 为可预览 Markdown 接入通过 File Service 获取文本的预览视图，复用 SafeMarkdown；对已删除、缺失、不可预览和无权限状态显示明确反馈并禁用相应操作。
- [x] 5.6 补充前端单元 / 组件测试，覆盖 Live 与 Replay 一致展示、Markdown 预览、仅可下载文件、不可访问状态和敏感字段不进入前端状态。

## 6. 端到端验收与演进收口

- [x] 6.1 在真实 MySQL、Java Runtime 和 Python DeepSearch 环境执行验收：产物生成 -> Live 交付区 -> Markdown 预览 / 下载 -> History Replay -> 软删除后不可访问。
- [x] 6.2 验证 Runtime Event、Replay、前端 API 请求和浏览器响应均不包含 Artifact 正文之外的存储路径、`storageKey`、`storageRef`、对象 key 或持久化访问 URL。
- [x] 6.3 更新交接文档，记录本地 Adapter 配置、当前可信单用户授权边界、已支持格式、后续 OSS Adapter / 签名访问 / 生命周期治理和更多 Renderer 的接入前提。
