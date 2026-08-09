# Artifact Renderer 与阅读体验阶段交接

> **当前权威状态：2026-08-09，`productize-artifact-renderer-experience` 已完成实现与真实验收。**
>
> 本文记录“Artifact 文件服务、交付体验与运行过程 UI 产品化”版本的第二个小阶段。
> 第一阶段文件服务合同仍以 `docs/artifact-content-access-release-handoff.md` 为准；本阶段没有改变
> Artifact Ledger、`ArtifactContentStore` Port、HTTP 路由或 `artifact_read` 的既有职责。

## 1. 本阶段产品结果

用户现在可以从 Live Run、最终交付区或 History Replay 的同一种 Artifact 文件卡打开独立 Markdown
Reader。长文不再展开在会话卡片内，也不再改变会话消息高度或自动滚动位置；桌面端提供目录侧栏和受控
阅读宽度，移动端使用同一业务组件切换为近全屏布局和折叠目录。

正式链路为：

```text
Artifact Ledger / Runtime Binding / Replay Fact
  -> ArtifactPreviewPolicy
  -> ArtifactDeliveryFileMapper
  -> Live ARTIFACT_CREATED / final fileList / Replay / metadata
  -> preview.kind=markdown + preview.schemaVersion=v1
  -> 前端 sanitizeArtifact 嵌套白名单
  -> ArtifactRendererRegistry 精确匹配 markdown/v1
  -> ArtifactContentDataSource 按用户动作请求 preview
  -> ArtifactPreviewDialog 管理请求、焦点和正文生命周期
  -> MarkdownArtifactRenderer + SafeMarkdown 安全渲染
```

未知 kind、未知版本或旧事件缺少 descriptor 时，客户端不请求正文、不根据工具名或 MIME 猜 Renderer，
只显示通用文件身份和仍被明确允许的下载能力。

## 2. 冻结的预览合同

后端使用普通 Java 类 `ArtifactPreviewDescriptor`，没有使用 Java `record`。首个正式合同固定为：

```json
{
  "kind": "markdown",
  "schemaVersion": "v1"
}
```

descriptor 只描述文件服务返回的受控内容形态与合同版本，不指定 React 组件，也不包含动态 `data`、
正文、路径、URL、`storageKey` 或 `storageRef`。

`previewSupported=true` 必须同时存在受支持的 descriptor。descriptor 缺失时，即使旧 payload 中仍有
`previewSupported=true`，新客户端也必须 fail closed。`downloadSupported` 是独立 capability，不因本地
Renderer 未注册而自动关闭。

Runtime Event 顶层继续使用 `schemaVersion=v1`；`preview` 是 Artifact payload 的向后兼容可选字段，
没有为这一局部扩展升级整个 Runtime Event 协议。

## 3. 后端职责

### ArtifactPreviewPolicy

唯一的预览 capability 计算策略，输入包括：

- 当前 `ArtifactAccessState`；
- 规范化后的 MIME；
- 受控 `.md` 文件名 fallback；
- 已知文件大小；
- 固定 `64 KiB` Markdown preview 预算。

大小未知、超过预算、格式未知或访问状态不是 `AVAILABLE` 时不生成 descriptor。Live、最终 `fileList`、
Replay 与 metadata 不再分别维护 MIME 白名单或阈值。

### ArtifactDeliveryFileMapper

只负责把 Ledger、Runtime Binding 或 Replay Fact 转换为公开交付投影。公开投影包含身份、名称、类型、
大小、摘要、来源阶段、访问状态、descriptor 与 capability，不传播内部 locator。

最终 `ArtifactDeliveryFileEntity.artifactKey` 是当前 Run 内的逻辑 Artifact 绑定身份，不是 OSS/S3 的对象
key；前端 Runtime Artifact 模型不接收该字段。对象存储 locator 仍只能存在于 Ledger、Access Service 与
Store Adapter 内部。

### ArtifactContentAccessService

descriptor 和 capability 是投影时快照，不是永久授权。metadata、preview 和 download 动作仍重新执行：

```text
runId + artifactId 账本查询
-> 可交付/软删除/Run 归属检查
-> ArtifactAccessAuthorizer
-> ArtifactContentStore.inspect
-> 以当前物理大小和状态重新计算 capability
-> preview 或流式 download
```

因此，页面曾显示可预览也不保证稍后的动作成功。物理缺失、软删除、授权拒绝和当前不可预览继续返回
受控 404、403、409，且不泄露底层异常或路径。

### Live、final、Replay 与 metadata

四条交付路径都复用同一 mapper 和 policy：

- Live `ARTIFACT_CREATED`：即时文件身份与能力快照；
- `AutoAgentExecuteResultEntity.fileList`：当前 Run 最终交付；
- History Replay：保留历史 Artifact 身份；
- metadata：Store inspect 后的动作时权威能力。

Replay 对软删除 Artifact 保留名称、类型、大小、来源和历史关联，但固定降级为：

```text
accessState: NOT_FOUND
preview: null
previewSupported: false
downloadSupported: false
```

## 4. 前端职责

| 模块 | 唯一职责 | 明确不承担 |
| --- | --- | --- |
| `sanitizeArtifact` | 对公开 Artifact 和嵌套 descriptor 做白名单清洗 | 保存 locator、正文或持久 URL |
| `ArtifactContentDataSource` | 请求 preview、即时构造 download href、映射 HTTP 错误 | 管理 SSE、Replay 或 Runtime reducer |
| `useArtifactPreview` | Reader 请求状态、Abort、竞态身份和正文释放 | 选择 Renderer 或解释 Markdown |
| `ArtifactRendererRegistry` | 精确映射 `(kind, schemaVersion)` 到已注册实现 | 按工具名、MIME、文件名或 presentation 猜测 |
| `ArtifactReferenceItem` | 文件身份、摘要、状态和显式操作入口 | fetch、保存正文、展开长文或滚动会话 |
| `ArtifactReferenceList` | 维护一个当前选中 Artifact | 缓存多个 Reader 正文 |
| `ArtifactPreviewDialog` | Portal、焦点、关闭、下载、状态与 Reader scroll root | 解析工具 JSON 或访问 storage |
| `MarkdownArtifactRenderer` | 文档排版、目录、锚点、复制和内容内导航 | 获取正文、鉴权或解释 DeepSearch 引用语义 |
| `SafeMarkdown` | 统一 Markdown 安全管线 | 允许调用方绕过 sanitize 或启用任意 HTML |

Gateway 的错误映射固定为：

```text
403 -> FORBIDDEN
404 -> NOT_FOUND
409 -> UNAVAILABLE
其他失败 -> NETWORK_ERROR
```

错误响应正文不会进入 Reader 状态或用户文案。Reader 关闭、切换 Artifact 或卸载时中止请求，并通过请求
身份拒绝迟到响应；关闭后正文降回 `IDLE`，再次打开会重新鉴权和读取。

## 5. Renderer Registry 与未来扩展

生产 Registry 当前只注册 `markdown/v1`。新增 Renderer 的标准步骤是：

1. 明确该内容形态具有稳定产品价值，而不是仅因某个工具刚好产生一种文件；
2. 后端发布新的安全内容合同，例如 `json/v1`，并在统一 policy 中声明适用条件与预算；
3. 文件服务提供对应的受控表示，保持每次动作重新鉴权；
4. 前端在既有 Registry 注册精确版本实现，复用 Gateway、Reader Host 和访问状态；
5. 增加合同、安全降级、响应式、真实内容与未知版本测试。

不得提前创建 JSON、图片、PDF、Office 或表格占位 Renderer，也不得为每个 tool、skill 或模型创建专属
文件 Renderer。新工具只要生成符合 `markdown/v1` 的 Artifact，就直接复用当前实现。

Rich Tool 过程投影与 Artifact 文件内容合同必须继续分离：

```text
Rich Tool 过程 UI: presentation.kind + presentationSchemaVersion + presentationData
Artifact 文件内容: preview.kind + preview.schemaVersion + File Service response
```

## 6. Markdown 安全与阅读体验

`SafeMarkdown` 现有三个受控变体：`compact`、`answer`、`document`。共同安全顺序为：

```text
remark-gfm
-> rehype-sanitize
-> rehype-slug
```

本阶段只新增轻量 `rehype-slug`，没有引入富文本编辑器或语法高亮引擎。原始 HTML、script、iframe、
事件属性和危险协议不能进入可执行 DOM；HTTP/HTTPS 外链使用 `target=_blank` 与
`rel="noopener noreferrer"`；远程图片不会自动加载，以受控占位表达。

Markdown Reader 提供：

- 安全渲染后的 h1-h3 稳定、去重 slug，支持中文和重复标题；
- 至少三个有效标题时显示目录；
- 以 Reader 自身 scroll root 为作用域的 `IntersectionObserver` 高亮与目录跳转；
- 标准 fragment 导航，不猜测普通 `[1]` 或 DeepSearch 特有引用语义；
- GFM 表格和代码块独立横向滚动；
- 代码块纯文本复制与稳定尺寸反馈；
- 桌面约 `68-74ch` 正文行宽、固定字号、`letter-spacing: 0`；
- 320px 起始宽度的长文件名、折叠目录、固定操作栏和无页面级横向溢出；
- `prefers-reduced-motion`、Escape、遮罩、焦点陷阱和关闭后 `focus({ preventScroll: true })`。

文件卡、Dialog 与 document Markdown 均使用 CSS Modules。普通回答和工具详情继续使用原有基础样式，
不继承 Artifact document 的长文排版。

## 7. 真实验收

验收环境：真实 MySQL、Java `8091`、Python DeepSearch `18081`、Vite `5173`，Java/Python 共用本地
Artifact 根目录。

```text
sessionId:        artifact-renderer-e2e-20260809-1547
runId:            39ab3016-3d38-40a5-b56b-0c359b0dfbee
requestId:        74a37036-6dad-42bc-8dc0-d61d4d0df653
toolInvocationId: 8fc98a78-4487-4ea8-8992-67a81a35b336
```

真实 DeepSearch 共得到 `39` 个 Live Runtime Event，终态为 `RUN_COMPLETED`，工具终态为 `SUCCEEDED`。

```text
DeepSearch evidence package
artifactId: bf0781d9fd1940e2832f5469a35fc889
size:       47261
preview:    markdown/v1
state:      AVAILABLE

正式 Markdown 报告
artifactId: 63b3b28bcd6242c6be82f70598ce5373
name:       2026H1-enterprise-genai-software-development-research.md
size:       11121
preview:    markdown/v1（删除前）
```

删除前已验证 metadata、preview、download 均为 `200`，preview/download 长度均为 `11121`，下载文件名
正确，History Replay 提供 `markdown/v1`。桌面 `1440x900` 与移动 `320x760` 的真实 Playwright 验收覆盖
Reader 打开、长文滚动、目录、表格、代码复制、下载、关闭焦点、会话滚动不变、重新打开再次请求、无
横向溢出和 Console 零错误，共 `2/2` 通过。

项目当前没有用户删除 API。本次验收在真实 MySQL 中仅对正式报告的精确单行账本记录执行软删除：

```text
updated rows: 1
deleted:      1
deleted_at:   SET
```

物理文件没有删除。删除后 metadata、preview、download 均为 `404`；Replay 仍保留历史身份并关闭 descriptor
与两项 capability。环境驱动的删除态 Playwright 在桌面和移动端再次 `2/2` 通过，确认卡片显示“文件当前
不可访问”、不存在预览/下载入口、不发起 Artifact Content 请求、Console 零错误，并保存页面与卡片截图。

真实 E2E 默认跳过，避免依赖已经变化的本地历史数据。运行时必须显式提供：

```text
ARTIFACT_E2E_SESSION_ID
ARTIFACT_E2E_RUN_ID
ARTIFACT_E2E_ARTIFACT_ID
ARTIFACT_E2E_ARTIFACT_NAME
ARTIFACT_E2E_EXPECT_DELETED=true|false
```

可选 `ARTIFACT_E2E_API_BASE_URL`，默认 `http://127.0.0.1:8091`。

## 8. 安全审计结果

代码审计确认 `storageKey`、`storageRef` 等字段在 Ledger、Artifact runtime、Access Service、Locator 与
Store Adapter 中的出现属于内部实现；公开 `ArtifactDeliveryFile`、`ArtifactCreatedPayload`、metadata、
Runtime Event、Replay DTO 和前端 `ArtifactReference` 均不包含这些 locator。

真实响应审计覆盖 session Replay、单 Run Replay、可访问 metadata、软删除 metadata/preview/download
错误和错误 Run 请求。结果均为：

```text
storageKey/storageRef 及 snake_case 变体: 0
previewUrl/downloadUrl:                       0
本地绝对路径、file://、artifact storage 路径: 0
持久 Artifact preview/download URL:           0
```

从可访问 evidence package 的可见 Markdown 正文抽取 `195` 字符探针，SHA-256 为：

```text
313d4f37d3f721fcab3dc01b450d6576c77888f8df1e4f9062ab3ac047d96d96
```

该探针在 Replay、单 Run Replay、metadata 与全部受控错误响应中均为零命中。真实浏览器中它只在 Reader
打开期间存在；关闭后 DOM、`localStorage` 和 `sessionStorage` 均为零命中，且 Console 无错误。正文仍只
允许存在于用户主动发起且通过访问决策的 preview/download 响应和 Reader 的临时局部状态。

## 9. 回归基线

本阶段已完成以下验证：

- Java Artifact policy、content access、Live/final/Replay 投影与 Controller 定向测试：`24/24`；
- Java 八模块 `mvn -DskipTests package`：`BUILD SUCCESS`；
- 前端 Vitest：`23` 个测试文件、`78/78`；
- 前端 `npm run lint` 与 `npm run build`：通过；
- 真实 Reader Playwright 删除前桌面/移动 `2/2`，删除后桌面/移动 `2/2`；
- `git diff --check`：无空白错误，仅有 Windows 工作树 LF/CRLF 提示；
- `openspec validate productize-artifact-renderer-experience --strict`：通过。

`npm install` 报告既有依赖审计为 `1 moderate + 3 high`。本阶段没有执行 `npm audit fix`，因为自动升级会
引入与 Renderer 职责无关的依赖变化；后续应单独审计和升级。

## 10. 尚未实现与下一阶段

本阶段没有实现：

- JSON、纯文本、图片、PDF、Office、表格、音视频 Renderer；
- OSS、S3、MinIO Adapter、历史文件迁移、CDN 或短期签名 URL；
- 多用户认证、项目/租户授权、配额、审计、加密、保留期与物理清理；
- 用户删除 API 或文件治理 UI；
- Rich Tool 过程 UI 的整体产品化重构；
- 第二个 Rich Tool。

下一小阶段若接入对象存储，应只新增 `ArtifactContentStore` Adapter 与必要的迁移/短期访问基础设施，并
保持现有 `runId + artifactId` HTTP 身份、公开 DTO、`ArtifactPreviewPolicy`、Registry、Reader 和前端
Gateway 不变。签名 URL 如确有必要，只能是一次授权动作产生的短期基础设施结果，不能写入 Ledger、
Runtime Event、Replay 或长期前端状态。

开始下一阶段前先使用新的 OpenSpec explore 审计 Local Adapter、Locator、配置、历史数据规模和部署方式；
不要把 OSS、多租户治理、统一运行过程 UI 与第二个 Rich Tool 混在一个 change 中。
