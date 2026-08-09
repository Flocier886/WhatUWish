## Context

`add-artifact-content-access` 已经建立后端拥有的 metadata、Markdown preview 和流式 download API，并通过 `ArtifactContentStore` Port 隔离本地存储。Live `ARTIFACT_CREATED`、最终 `fileList` 和 History Replay 也已经使用统一 `ArtifactDeliveryFile` 字段。当前前端却仍在 `ArtifactReferenceItem` 内部拼接 URL、发起请求、保存正文、滚动卡片并直接调用 `SafeMarkdown`，长文会撑开会话消息，且无法为其他内容形态提供稳定扩展点。

现有 `previewSupported` 只能表达“可以尝试预览”，不能说明预览响应应交给哪一种 Renderer。若未来仅按 MIME、文件扩展名或工具名在前端判断，会重新制造工具来源耦合。与此同时，Runtime/Replay 投影当前主要按 MIME 判断 Markdown 能力，而文件服务 metadata 还会检查物理内容和 `64 KiB` 预算；两者必须共享同一策略并明确快照能力与动作时权威校验的关系。

本变更涉及 domain、runtime presentation、HTTP 内容访问和 React 阅读体验，但不改变 Artifact Ledger、Agent observation、`artifact_read` 或存储 locator 边界。用户是查看调研 Artifact 的最终使用者；后续维护者还需要在不修改文件卡和会话模型的前提下增加 JSON、纯文本、图片 Renderer，或替换为对象存储 Adapter。

## Goals / Non-Goals

**Goals:**

- 建立后端拥有、版本化且不含存储信息的 Artifact 预览描述合同。
- 使 Live、最终 `fileList`、Replay 和 metadata 在相同事实下使用同一 capability 与预览描述策略。
- 将内容访问、Reader 生命周期、Renderer 选择和 Markdown 展示拆分为独立职责。
- 提供专业、安全、响应式且可通过键盘使用的 Markdown 长文阅读体验。
- 为未来内容形态和存储方式留下稳定扩展接缝，同时保持未知格式安全降级。
- 保持历史事件兼容、正文按需读取和访问动作时重新鉴权。

**Non-Goals:**

- 不实现 JSON、纯文本、图片、PDF、Office、表格或音视频 Renderer。
- 不实现 OSS/S3/MinIO Adapter、签名 URL、CDN、历史迁移或大文件在线预览。
- 不引入用户、项目或租户治理，不新增删除、保留期、配额或审计 UI。
- 不修改 DeepSearch 输出协议，不根据 `[1]` 等偶然文本猜测引用语义。
- 不重构普通 Tool / Rich Tool 过程 UI、Runtime Event 顶层协议或 Ledger 表。
- 不引入语法高亮引擎；首期代码块只提供清晰排版、横向滚动和复制操作。

## Decisions

### 1. 后端以普通 Java 类提供版本化预览描述

新增普通 Java 值对象 `ArtifactPreviewDescriptor`，不使用 Java `record`。首个合同为：

```text
preview.kind = markdown
preview.schemaVersion = v1
```

`ArtifactDeliveryFile`、最终 `ArtifactDeliveryFileEntity` 和 `ArtifactCreatedPayload` 增加可选 `preview` 字段，同时暂时保留 `previewSupported` 作为能力位和兼容字段。`previewSupported=true` 必须意味着当前投影同时提供一个受支持的 descriptor；descriptor 缺失时客户端不得仅凭 capability 猜测内容形态。

选择嵌套 descriptor 而非平铺 `rendererName`：后端声明的是预览响应的内容合同，不是指定某个 React 组件；未来可增加 `json/v1`、`text/v1`、`image/v1`，而无需把工具名或 UI 实现写入领域模型。descriptor 不携带正文、URL、存储引用或任意动态 `data`。

替代方案是继续使用 MIME。MIME 是内容元数据，却不能表达经过服务端转换后的表示形式和版本，也会迫使每个客户端重复映射，因此拒绝。替代方案是复用 Rich Tool 的 `presentation.kind/data`，这会混淆工具过程投影与文件内容交付，也拒绝。

### 2. 单一预览策略统一格式、大小和 capability

新增轻量 `ArtifactPreviewPolicy`，或将等价逻辑集中在 Artifact content 包内的单一策略对象。它根据规范化 MIME、受控文件名后缀、已知大小、访问状态和预览字节预算生成 descriptor；调用方不得各自维护 Markdown 白名单或大小阈值。

投影阶段使用账本中可用的文件大小计算快照能力；大小缺失或超过预算时 fail closed，不声明在线预览。metadata 动作仍须通过 Store `inspect` 获取实际物理大小并重新计算，它是用户动作时的权威结果。文件在事件产生后删除、失效或被拒绝时，preview API 可以返回受控 403/404/409，前端必须处理该状态，不能把历史快照理解为永久授权。

Live、最终结果和 Replay 均通过 `ArtifactDeliveryFileMapper` 使用同一 policy。Replay 保留已删除 Artifact 的历史身份，但返回不可访问状态、空 descriptor 和关闭的 capability。该变更不新增数据库字段；descriptor 始终从既有事实推导。

### 3. Runtime Event v1 采用向后兼容的可选字段扩展

顶层 Runtime Event 仍为 `schemaVersion=v1`。新增 `preview` 是 Artifact payload 的可选扩展，旧客户端会忽略它；新客户端对缺少 descriptor 的旧事件 fail closed，只显示通用文件卡和仍被明确允许的下载动作，不按 MIME、扩展名、工具名或 presentation 猜 Renderer。

前端 `sanitizeArtifact` 必须对嵌套 descriptor 单独白名单校验，只接受 `kind` 与 `schemaVersion` 的受控字符串。未知 kind/version 可以进入受控模型供 Registry 判断，但任何 `url`、`content`、`storage*`、路径或额外动态字段都不得进入长期状态。

替代方案是直接升级全部 Runtime Event 到 v2。当前变更没有改变事件身份、顺序或其他 payload，整体升级会扩大兼容成本，因此不采用。

### 4. Artifact Content Gateway 独立于 RuntimeDataSource

新增 `ArtifactContentDataSource` 接口与 HTTP 实现，职责仅包括：

```text
loadPreview(runId, artifactId, signal)
buildDownloadHref(runId, artifactId)
```

Gateway 使用与 Runtime API 相同的基础地址解析工具，但不并入 `RuntimeProvider` 和 `RuntimeDataSource`。Runtime DataSource 管理运行事实与 SSE，Artifact Content Gateway 管理用户主动内容访问；两者生命周期和错误语义不同。下载 href 只在渲染动作入口即时构造，不写入 reducer、Replay 或持久状态。

HTTP 状态映射为受控前端错误：403 为无权访问，404 为不存在或已删除，409 为当前不可预览，其他失败为网络/服务错误。响应正文不作为错误信息直接展示。

### 5. Reader Host 拥有请求状态，文件卡保持纯展示

`ArtifactReferenceList` 管理当前选中的 Artifact；`ArtifactReferenceItem` 只呈现身份、摘要、状态和显式预览/下载操作，不再作为整张嵌套按钮，也不保存正文。`ArtifactPreviewDialog` 作为 Reader Host，拥有以下状态机：

```text
IDLE -> LOADING -> READY
               -> FORBIDDEN
               -> NOT_FOUND
               -> UNAVAILABLE
               -> NETWORK_ERROR
```

打开时按需请求，关闭、切换 Artifact 或卸载时中止 `AbortController`。每次请求使用稳定请求序号或 signal 校验，旧响应不得覆盖新选择。关闭后丢弃正文，重新打开重新鉴权和读取，避免软删除后长期展示缓存正文。

Reader 使用现有 Radix Dialog 提供 Portal、焦点陷阱、Escape 和关闭后的触发器焦点恢复。正文在独立滚动容器中渲染，不改变 `conversation-scroll` 的高度，因此不调用卡片 `scrollIntoView`，也不触发会话自动跟随逻辑。Dialog 打开前后的会话 `scrollTop` 必须保持。

### 6. Registry 精确匹配 kind 与版本，只注册真实能力

新增 `ArtifactRendererRegistry`，使用显式 `(kind, schemaVersion)` 键映射 Renderer。Registry 接收受控 descriptor 和已读取内容，不负责发请求、不读取工具来源，也不修改 Runtime 状态。本阶段只注册 `markdown/v1`。

未知 kind、未知版本、缺少 descriptor 或本地未注册实现时，系统不请求预览并显示受控“不支持在线预览”状态；文件卡继续依据独立的 `downloadSupported` 提供下载。未来新增 Renderer 的标准步骤是：后端 policy 声明新 descriptor、文件服务提供对应安全表示、前端注册实现并增加合同测试。不得提前创建空 Renderer 或为每个工具建立注册项。

### 7. SafeMarkdown 保持安全内核，Document Renderer 拥有阅读表达

`SafeMarkdown` 继续统一配置 `react-markdown`、GFM 和 sanitize，不启用任意原始 HTML。它提供明确的 `compact`、`answer`、`document` 变体或等价受控扩展方式；安全协议、外链属性和禁用元素不能由调用方绕过。

`MarkdownArtifactRenderer` 使用 document 变体并负责：

- 固定层级的 h1-h4、正文、列表、引用和分隔线排版；
- 约 `68-74ch` 正文行宽、固定字号和 `letter-spacing: 0`；
- GFM 表格的独立横向滚动；
- 行内代码和代码块的区分、代码块横向滚动及图标复制按钮；
- 长 URL、长单词和窄屏溢出治理；
- 禁止 Markdown 自动加载任意远程图片，避免跟踪请求；首期以受控占位或链接降级；
- 外链使用安全协议转换及 `target=_blank`、`rel=noopener noreferrer`；同文档 fragment 只在 Reader 内跳转。

Artifact 专属样式迁移到 CSS Modules，删除卡片内嵌预览和重复 `.markdown-content` 全局规则。普通回答、工具详情和 Timeline 的视觉只保持等价基础样式，不被 document 排版污染。

### 8. 目录从安全渲染后的标题生成

Markdown 先经过安全转换，再由受信任的 slug 插件生成稳定、去重的标题 id。Reader 在自身容器内读取已渲染的 h1-h3 构造目录；当有效标题数量不足时不显示目录。使用 Reader scroll root 的 `IntersectionObserver` 标记当前章节，点击目录只滚动正文容器。

标准 Markdown fragment 链接可以定位同文档标题。Renderer 不解析 DeepSearch 特有引用编号、不把普通 `[1]` 猜成来源、不改写外部 URL；若产物希望支持引用跳转，产物本身必须提供标准 Markdown 链接或后续版本化内容合同。

### 9. 阅读面板采用响应式而非两套业务组件

桌面端 Dialog 使用稳定的 viewport 约束和“可选目录侧栏 + 正文”布局，正文不是嵌套卡片；移动端同一组件切换为全屏/近全屏面板、固定操作栏和折叠目录。文件名、按钮和长标题必须在 `320px` 起始宽度内换行或截断，不能与关闭、下载操作重叠。

加载、错误和空内容使用可访问 status/alert；所有图标按钮具有名称和 tooltip。动画尊重 `prefers-reduced-motion`。不通过 viewport 宽度缩放字体。

## Risks / Trade-offs

- [账本大小与物理文件大小可能不一致] → 投影按账本事实 fail closed，metadata/preview 动作重新 inspect 并作为最终判断；测试覆盖超限与物理变化。
- [新增 descriptor 使 Artifact payload 略微扩大] → 仅增加两个短字符串，不携带动态 data 或正文；保持可选字段和 Event v1 兼容。
- [关闭后丢弃正文会导致重新打开再次请求] → 换取重新鉴权和软删除及时生效；64 KiB 上限使首期成本可控。
- [目录依赖标题 id 和 DOM 观察] → slug 与 DOM 查询只作用于已安全渲染的 Reader 容器，增加重复标题、中文标题和无标题测试。
- [CSS 隔离可能改变普通回答排版] → 先为 SafeMarkdown 各使用场景补行为和截图基线，只迁移 Artifact 专属规则，避免顺带重做整个运行 UI。
- [外部图片不自动加载会降低部分 Markdown 表现力] → 首期优先隐私和可控性；未来通过版本化 image Renderer、代理或授权策略正式接入。
- [Registry 可能被过度抽象] → 仅实现精确键映射和一个 Markdown 注册项，不引入插件发现、动态加载或工具级配置。
- [Dialog 与会话自动跟随可能争用焦点或滚动] → 使用 Portal 和独立 scroll root，增加打开/关闭前后 `conversation-scroll` 位置与焦点回归测试。

## Migration Plan

1. 先增加 descriptor 普通 Java 类、预览 policy 和投影测试，以可选字段保持现有前端可运行。
2. 扩展 metadata、Live、final 和 Replay payload，并验证没有内部 locator、正文或 URL 泄漏。
3. 前端先接受和清洗 descriptor，再引入 Gateway、Registry 与 Reader；未识别 descriptor 始终保留下载降级。
4. 将文件卡切换为显式动作入口，移除内嵌正文与 `scrollIntoView`。
5. 接入 Markdown document Renderer、目录和隔离样式，完成单元、组件、响应式与安全测试。
6. 用新的真实 DeepSearch Artifact 验收 Live、最终交付、预览、下载、Replay、关闭返回和软删除降级。
7. 回滚时可以先关闭新 Reader 并退回下载卡；后端新增 descriptor 是可选投影字段，不影响第一阶段文件 API、账本或物理文件。

## Open Questions

- 实施时确认 `rehype-slug` 是否足以满足中文、重复标题和 sanitize 顺序；如引入其他依赖，必须限定为标题结构处理，不能引入整套富文本编辑器。
- 真实 DeepSearch Markdown 是否已经使用标准 fragment 引用；若没有，本阶段只保证标题导航，不扩张到 DeepSearch 内容协议修改。
- Reader 首期目录阈值可在实现和视觉验收中确定，建议至少三个有效 h1-h3 标题时显示，避免短文产生多余导航。
