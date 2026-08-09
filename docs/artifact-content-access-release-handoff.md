# Artifact Content Access 阶段交接

> **当前权威状态：2026-08-09，`add-artifact-content-access` 实现与真实验收完成。**
>
> 本文记录“Artifact 文件服务、交付体验与运行过程 UI 产品化”版本的第一个小阶段。
> 后续开发必须保持本阶段冻结的内容访问协议与职责边界，不得恢复 Java 复用
> `artifact_read` 为用户预览正文，也不得让前端读取 Artifact storage。

## 1. 本阶段产品结果

DeepSearch 生成并登记真实 Artifact 后，用户现在可以在 Live Run 与 History Replay 中看到同一份
交付文件卡片，并通过后端拥有的文件服务按需预览 Markdown 或下载原文件。

正式链路为：

```text
Python / Java Tool 生成 Artifact
  -> Artifact Ledger 登记内部 storage locator
  -> 统一 ArtifactDeliveryFile 投影
  -> Live ARTIFACT_CREATED / 最终 fileList / History Replay
  -> 前端交付文件卡片
  -> 用户主动请求 Artifact Content API
  -> ArtifactContentAccessService 完成账本、作用域和授权判定
  -> ArtifactContentStore Port
  -> LocalArtifactContentStore 流式读取
```

`artifact_read` 的职责保持不变：它只为 ReAct / Agent 下一步决策提供受限正文片段。用户预览、
下载、前端卡片和历史回放均不调用该工具。

## 2. HTTP 文件服务合同

文件身份始终使用 `runId + artifactId`，客户端不能传入文件名、路径、`storageKey` 或 `storageRef`
定位内容。

| 方法 | 路径 | 成功语义 |
| --- | --- | --- |
| `GET` | `/api/v1/artifacts/runs/{runId}/{artifactId}` | 返回受控 metadata 与 capability，不返回正文或 URL |
| `GET` | `/api/v1/artifacts/runs/{runId}/{artifactId}/preview` | 对受支持且未超限的 Markdown 返回 `text/plain; charset=UTF-8` |
| `GET` | `/api/v1/artifacts/runs/{runId}/{artifactId}/download` | 使用 `StreamingResponseBody` 和 attachment 语义流式下载 |

metadata 的公开字段为：

```text
artifactId
runId
name
artifactType
mimeType
size
summary
sourceStage
accessState
previewSupported
downloadSupported
```

受控访问状态：

- `AVAILABLE`：内容存在且当前动作可用。
- `UNAVAILABLE`：账本身份有效，但 locator、物理文件、格式或预览预算不满足。
- `FORBIDDEN`：授权 Adapter 拒绝当前主体。
- `NOT_FOUND`：身份不存在、Run 归属不匹配、软删除或不属于可交付 Artifact。

当前 HTTP 映射为 `FORBIDDEN -> 403`、`NOT_FOUND -> 404`、`UNAVAILABLE -> 409`。错误体只返回
受控状态和 `ARTIFACT_UNAVAILABLE`，不包含底层异常或物理路径。

下载文件名会移除 CR/LF 并使用 UTF-8 `Content-Disposition: attachment`；无法解析的 MIME 降级为
`application/octet-stream`。下载使用输入流转发，不将完整文件强制缓冲到 Java 堆内存。

## 3. 领域职责与存储隔离

### ArtifactContentAccessService

唯一的用户内容访问领域入口，固定按以下顺序决策：

1. 使用 `runId + artifactId` 查询账本；
2. 校验 `deleted != 1`、`visibility=visible`、`artifactRole=output`；
3. 排除 `llm_response`、`tool_result`、`inline_summary` 等伪 Artifact；
4. 通过 `ArtifactAccessAuthorizer` 校验主体和 Run 作用域；
5. 在通过后构造内部 `ArtifactContentLocator`；
6. 通过 `ArtifactContentStore` 执行 inspect、preview 或 download。

Controller 只承担 HTTP 输入/输出适配，不查询 Artifact Ledger，不读取 locator，也不访问文件系统。

### ArtifactContentStore Port

Port 由 domain 拥有，输入 `ArtifactContentLocator`，输出内容大小、受限预览字节或下载流。
Locator 可以在 Access Service 与 Store Adapter 内部携带 `storageKey` / `storageRef`，但不得越过这条
边界进入 Runtime Event、Replay DTO、API DTO、错误响应或前端状态。

### LocalArtifactContentStore

首个 Adapter 使用配置：

```yaml
artifact:
  content:
    local-root: ${AI_AGENT_ARTIFACT_STORAGE_DIR:}
```

解析优先级为 Spring 配置值、环境变量 `AI_AGENT_ARTIFACT_STORAGE_DIR`、最后是进程工作目录下的
`data/artifact-storage`。Java 与 Python 必须指向同一个权威根目录。

Local Adapter 会规范化 locator，验证目标仍位于根目录内，并要求目标是普通文件。路径逃逸、物理缺失、
目录、不可读文件和预览超限都转换为不携带路径的受控存储错误。

## 4. 当前格式与预览边界

第一批只为以下内容提供预览：

- MIME 为 `text/markdown`；
- MIME 为 `text/x-markdown`；
- 或文件名以 `.md` 结尾；
- 且内容大小不超过 `64 KiB`。

preview 返回原始纯文本 Markdown，再由前端既有 `SafeMarkdown` 执行安全渲染。文件服务不生成 HTML，
不承担 Markdown 排版和 Renderer 视觉职责。超过 `64 KiB` 的 Markdown 明确声明
`previewSupported=false`，但物理内容正常时仍保留下载能力。

所有通过访问决策的文件都可下载；PDF、Office、JSON、表格、图片和音视频在线 Renderer 尚未实现。

## 5. 授权边界

当前 `ArtifactContentApplicationService` 使用 `ArtifactAccessSubject.localTrustedSubject()`，表示本地可信
单用户部署。`ArtifactAccessAuthorizer` Port 已预留主体和作用域，但当前实现不是多用户认证，也不能把
URL 中的 `runId` 误称为权限证明。

接入真实用户、项目或租户后，应替换 Authorizer Adapter，并从认证上下文构造主体；不应改写 Controller、
文件 API 路由或 Store Port。

## 6. Live、最终交付与 Replay

`ArtifactDeliveryFileMapper` 统一映射 Artifact Ledger、运行时 Artifact binding 和 Replay entry。
Live `ARTIFACT_CREATED`、最终 `AutoAgentExecuteResultEntity.fileList` 与 History Replay 使用相同字段和
capability 规则，前端不根据工具名或 `presentation.kind` 猜测文件读取方式。

软删除语义已经在真实 MySQL 中验证：

- metadata、preview、download 均变为 `404`；
- Artifact Ledger 历史行与来源关系保留；
- Replay 仍保留 `ARTIFACT_CREATED` 历史事实；
- Replay 中 `accessState=NOT_FOUND`；
- `previewSupported=false`、`downloadSupported=false`；
- 前端仍显示历史卡片和“文件当前不可访问”，不再渲染操作按钮。

为区分运行能力与历史事实，Repository 保留两种明确查询：

- `findByRunIds`：只读取当前可复用 Artifact，继续排除软删除记录；
- `findByRunIdsIncludingDeleted`：供 `ExecutionLedgerReadService` 组装历史事实，包含软删除记录。

不得为了 Replay 直接放宽可复用查询，否则软删除 Artifact 可能重新进入 Agent 或最终交付候选。

## 7. 安全边界

以下信息不得出现在 Runtime Event、Replay、metadata、最终 fileList 或前端状态：

```text
storageKey / storageRef
storage_key / storage_ref
本地绝对路径
对象存储 key
downloadUrl / previewUrl
持久化或可复用访问 URL
Artifact 正文
```

正文只允许存在于用户主动发起且已通过访问决策的 preview/download 响应。工具内部 observation 与
服务日志可以按既有受控诊断策略使用内部信息，但它们不是前端协议，不能被 Runtime mapper 透传。

## 8. 真实验收记录

验收环境：真实 MySQL、Java `8091`、Python DeepSearch `18081`、Vite `5173`，Java/Python 共用本地
Artifact 根目录。

```text
sessionId:  artifact-content-final-20260809-1420
runId:      7b00ad55-3c60-4f92-bf4b-25877faf3a04
requestId:  cc20781d-b44b-4e51-8e46-69ce9780a505
artifactId: e00979e994a14a8d9ea029d66d421a39
```

验收结果：

- Live SSE 共收到 28 个 Runtime Event，并收到 1 个正式 `ARTIFACT_CREATED`；
- Artifact 为 `text/markdown`，大小 `32316` 字节；
- metadata、preview、download 与 History Replay 删除前均返回 `200`；
- preview 与 download 均为 `32316` 字节，SHA-256 一致；
- 使用错误 Run 请求同一 artifactId 返回 `404`；
- Chromium 中真实点击预览和下载成功，文件名为 `research-evidence-package.md`；
- 软删除目标账本行时精确匹配 1 行并更新 1 行，未删除物理文件；
- 软删除后三个文件接口均为 `404`，Replay 保留不可访问 Artifact 事实；
- 浏览器删除后状态无文件请求、无预览/下载按钮，文件链路 Console 错误为 0；
- SSE、metadata、删除前/后 Replay 和错误响应对内部字段、路径、对象 key、持久化 URL 为 0 命中；
- 从真实正文抽取的 200 字符探针未出现在 SSE、metadata 或 Replay。

回归结果：

- Java Artifact/Replay 相关定向回归通过；新增软删除历史事实测试后，本轮关键集合 `22/22` 通过；
- Python 完整测试 `116/116` 通过；
- 前端完整测试 `49/49` 通过；
- 前端 `build` 与 `lint` 通过；
- Java 全模块 `-DskipTests package` 通过；
- Java 全量测试曾停在既有外部 `RagAnswerAdvanceAdvisorIntegrationTest`，没有产生失败报告；本阶段未将
  该外部 RAG 测试阻塞误记为 Artifact 回归失败。

## 9. 未完成边界与后续接入前提

本阶段没有实现：

- OSS / S3 / MinIO Adapter 与历史文件迁移；
- 短期签名 URL、CDN、大文件高并发下载优化；
- 多用户认证、项目/租户授权、配额、审计、加密、保留期与物理清理调度；
- PDF、Office、JSON、表格、图片、音视频 Renderer；
- Markdown 专业排版、目录、代码块体验、引用导航和长文阅读优化；
- 用户侧删除 API 或生命周期管理 UI。

对象存储阶段应实现新的 `ArtifactContentStore` Adapter，并保持现有 API、DTO、Runtime Event、Replay 与
前端调用方式不变。若使用签名 URL，它只能是一次授权动作的短期基础设施结果，不能进入账本或 Replay。

## 10. 下一小阶段建议

下一小阶段应单独建立 OpenSpec change，主题建议为“Artifact Renderer 与交付区阅读体验产品化”。
优先解决已经在真实 Markdown 中确认的字体层级、行宽、标题/列表/代码块、引用导航、长文滚动与关闭/返回
体验；继续通过 File Service 获取正文，并保持 Renderer 由 MIME、capability 和版本化展示合同驱动。

该阶段不应顺带实现 OSS、多租户治理或第二个 Rich Tool。OSS Adapter 可以在文件访问协议稳定的前提下
作为后续独立小阶段接入；第二个 Rich Tool 应在文件交付和 Renderer 体验稳定后再启动。
