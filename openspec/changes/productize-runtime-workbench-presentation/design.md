## Context

项目已经具备 Runtime Event v1、Live SSE、History Replay、Rich Tool versioned presentation、Artifact 文件服务、Renderer Registry 与对象存储路由。当前权威事实仍由 Run/LLM/Tool/Artifact Ledger 和 Rich Runtime Event Ledger 持有，前端 reducer 只消费后端拥有的安全事件。

当前展示问题来自组织方式而非底层事实整体缺失：`deriveRunPresentation` 将 `TOOL_PROGRESS`、`TOOL_RESULT` 和 `ARTIFACT_CREATED` 展开为同级活动，`ConversationStream` 再用相似卡片逐条串行渲染；同一次 DeepSearch 因而产生多张搜索、选源、抓取、证据、终态和 Artifact 卡片。仓库还保留 `AppShell`、`CurrentRunWorkspace`、`RunTimeline` 和 `EventDetailPanel` 等早期工作区组件，但真实 `App.tsx` 没有采用，职责与当前会话展示已经分叉。

后端方面，Rich Tool 已通过 `startToolInvocation` / `finishToolInvocation` 保存同一 Tool Invocation 的 RUNNING 与终态，普通工具仍在执行完成后由 `DefaultToolRunner` 一次性调用 `recordToolCall`。因此普通工具执行期间没有可发布、可回放的开始事实。`RuntimeReplayEventMapper` 又只把每条 Tool Replay 投影成 `TOOL_RESULT`，无法重建完整生命周期。

本阶段跨越 Java Domain、Replay/Application、React 状态投影、布局与 Artifact Reader，且用户需要先独立审核后端。设计必须以职责分层和两拍实施门禁控制改动规模。

## Goals / Non-Goals

**Goals:**

- 让普通工具和 Rich Tool 都拥有可关联的开始、过程、终态和 Artifact 展示生命周期。
- 用一个纯展示 Operation 投影消除同一工具调用的重复卡片，同时保留原始事件事实与回放能力。
- 让主对话区负责可扫描的过程摘要，右侧工作区负责选中对象的完整受控详情。
- 继续严格区分普通工具安全字段、Rich Tool presentation 与 Artifact preview 三类合同。
- 收敛已有旧工作区组件，不制造第三套 Timeline、详情状态或文件 Reader。
- 在不改变 File Service 与对象存储合同的前提下完成 Artifact 长文阅读体验优化。
- 将后端实现、测试、说明和用户审核设置为前端开发的硬前置条件。

**Non-Goals:**

- 不重做 Ledger、Runtime Event Ledger、Artifact Ledger、File Service、MinIO 或历史迁移。
- 不让前端读取原始 Tool Result JSON、数据库、storage locator、持久 URL 或 Artifact 正文。
- 不为每个普通工具、skill 或未来工具预建专属 Renderer。
- 不修复 DeepSearch SSRF/DNS 误判、研究质量、逐来源正文 Artifact 或 Replay `dataIncomplete` 语义。
- 不引入第二个 Rich Tool、多租户治理、删除 UI、配额、权限体系或生产 Secret 治理。
- 不在后端审核停点之前实现前端工作台。

## Decisions

### 1. 泛化现有 Tool Invocation 生命周期，不新建平行账本

普通工具改为复用 `LedgerRecordingService.startToolInvocation` 和 `finishToolInvocation`：开始时保存一条 RUNNING Tool Invocation，执行完成后更新同一条记录。`recordToolCall` 可保留为旧调用方兼容入口，但 `DefaultToolRunner` 的正式路径不再为同一次调用创建第二条完成记录。

`LedgerFactService.startToolInvocation` 在持久化成功后发布 `TOOL_STARTED`；`finishToolInvocation` 继续在终态持久化成功后发布 `TOOL_RESULT`。DeepSearch 既有调用也自然获得开始事件，但它的专属 Progress、终态与 Artifact 链路不变。

选择该方案是因为 Tool Invocation Ledger 已经包含 `startedAt`、`finishedAt`、`status`、请求摘要和稳定 invocation ID。新建“运行中工具表”或只在内存/SSE 中发送开始消息会造成事实重复并破坏 Replay。

### 2. `TOOL_STARTED` 使用独立普通 Java Payload

新增 `ToolStartedPayload` 普通类，字段只包含关联与展示所需的稳定信息：`toolInvocationId`、`toolCallId`、父 LLM、step、toolName、RUNNING status、association 和受控 arguments summary。它不包含 response、原始 request JSON、metadata、secret、Artifact locator 或正文。

`RuntimeEventMapper.toolStarted` 只接受已持久化的 Tool Invocation。事件发布失败遵循现有安全日志策略，不回滚已提交 Ledger；绝不在持久化前发送“正在运行”的伪事实。

### 3. Replay 从一条 Invocation 重建开始与终态

`DefaultToolReplayProjector` 向受控 `ToolReplayEntry` 提供开始时间、结束时间和规范化状态。`RuntimeReplayEventMapper` 对每条 Invocation 生成：

```text
TOOL_STARTED(startedAt)
  -> 可选 TOOL_PROGRESS（由 RuntimeReplayAssembler 插入）
  -> TOOL_RESULT(finishedAt，只有真实终态存在时)
```

RUNNING Invocation 在非终态 Run 中只生成开始事件；若 Run 已终态但 Invocation 仍无终态，则保留开始事实并标记回放不完整，不能伪造失败结果。`PARTIAL_SUCCESS` 等既有终态必须按稳定语义保留，不能像当前 Replay 那样把所有非 SUCCESS 状态归为 FAILED。

开始事件使用确定性历史事件 ID，最终重新分配连续 sequence。Rich Progress 继续保留原有稳定 runtime event ID，并位于同一 invocation 的开始与终态之间。

### 4. 原始 reducer 与 `RuntimeOperation` 严格分层

`event-reducer.ts` 继续负责版本、身份、sequence、去重、终态和安全字段校验，只保存原始 Runtime Event 与公开 ArtifactReference。其上新增纯函数 Operation Projector，不写回 reducer，不产生第二份权威运行状态。

建议模型：

```text
RuntimeOperation
  operationId = toolInvocationId
  tool identity / association
  lifecycleState
  started event
  projected progress slots
  terminal result
  artifactIds
  occurredAt / updatedAt
```

投影按 `toolInvocationId` 聚合。`TOOL_STARTED` 创建 RUNNING Operation；`TOOL_PROGRESS` 更新同一 Operation；`TOOL_RESULT` 设置真实终态；`ARTIFACT_CREATED.sourceToolInvocationId` 只建立关联。缺少开始事件的旧 Live/Replay 数据允许由 Progress 或 Result 受控创建兼容 Operation，但要标记生命周期起点缺失，不能猜测时间。

### 5. Rich Progress 的合并策略属于 presentation adapter

通用 Operation Projector 不解析 DeepSearch 动态 JSON。Renderer/adapter Registry 只按 `presentation.kind + presentationSchemaVersion` 选择已注册适配器；适配器可以声明稳定 slot key 与 `replace`/`append` 合并策略。例如同一语义阶段的状态更新可原位替换，多轮搜索结果可按受控标识追加。

未知 kind/version 保留事件存在性并显示受控降级，不输出原始 JSON。该设计复用当前 DeepSearch presentation 合同，又避免按工具名建立分支。

### 6. 主对话区和详情工作区分工

主对话区只展示用户、模型回答、紧凑 Operation 摘要、Rich Tool 聚合过程与正式 Artifact 交付入口。Progress 不再全部成为同级卡片；正式 `ARTIFACT_CREATED` 是唯一主要文件交付卡，Rich `deep_search.artifact.v1` 只作为 Operation 阶段状态。

右侧工作区通过轻量 `RuntimeWorkspaceTarget` 保存当前选择，目标可以是 Operation、某个受控 Rich 阶段或 Artifact。详情数据始终从当前 reducer 状态和 Operation 投影派生，不复制正文或结果形成第三套 store。

默认选择跟随最新活跃 Operation；一旦用户手动选择历史目标，进入 pinned 状态，新事件不得抢占。目标失效、切换 Run 或关闭工作区时使用确定性回退规则。

### 7. 收敛旧组件而不是叠加新工作台

实现前先审计 `AppShell`、`CurrentRunWorkspace`、`RunTimeline`、`EventDetailPanel` 与当前 `ConversationStream`。可复用的布局、时间线条目和详情组件迁入真实页面；与 Operation 模型重复或只服务旧 Demo Console 的状态和文案应删除或替换。

不同时保留“原始 Event Timeline 详情”和“Operation 详情”两套同级产品入口。原始事件只可在受控诊断细节中按需呈现，不作为默认用户流程。

### 8. 右侧区域采用响应式弹性布局

桌面端采用稳定的主对话/详情双栏，详情宽度有明确最小值、最大值和持久于当前浏览会话的用户偏好；支持拖拽、折叠和详情专注模式。拖拽只改变布局状态，不改变运行或选择事实。

移动端不压缩成三栏，详情使用近全屏 Sheet，保留关闭、返回、Artifact 预览与下载操作。所有图标按钮使用项目现有 Lucide 图标与 tooltip，固定尺寸避免动态内容导致布局跳动。

### 9. Artifact Reader 继续复用既有内容访问责任链

保持 `ArtifactReferenceItem -> ArtifactPreviewDialog -> ArtifactRendererRegistry -> MarkdownArtifactRenderer -> SafeMarkdown`。工作区的 Artifact 详情只负责选择和文件摘要，正文仍在用户动作后通过 Content Gateway 与 Java File Service 获取。

文件卡、Reader 壳层、目录和 `document` Markdown 样式在现有组件内优化。宽表格与代码块局部滚动，远程图片继续安全占位，未知 `preview.kind/schemaVersion` 继续受控降级。

### 10. 两拍实施与审核门禁

第一拍只允许修改后端生命周期、投影、Replay 和相关测试，并处理本次必然触及的 Java `record`：`DefaultToolRunner.ToolPayloadView` 与 `DeepSearchRuntimeReplayProjection` 改为职责明确的普通类，不借机重构无关代码。

第一拍结束后必须更新独立 handoff，列出文件职责、调用流程、测试证据、未完成任务、阶段外问题和已修复中间故障，然后停止。只有用户明确审核批准，才能勾选审核门禁任务并开始前端。

第二拍实现前端 Operation、工作区、Reader 与 E2E。若发现既定事件合同缺少落地所必需字段，只允许小范围修改 Mapper/Payload/测试，并在最终 handoff 单列“前端阶段后端微调”，不得扩张 Ledger 或业务领域。

### 11. 最终体验整改采用 Run 过程组与可逆详情导航

用户体验审核确认，单纯把普通工具压缩为行、Rich Tool 聚合为卡仍不足以消除日志感。主对话区应把同一 Run 的所有工具调用收敛为一个“执行过程”组：运行中默认展开并突出当前动作，终态默认收缩为工具数量、成功/失败计数和最后摘要；用户手动展开或收缩后只保留组件级 UI 偏好，不进入 reducer、RuntimeOperation 或持久化事实。

组内普通工具使用紧凑时间线，Rich Operation 是重点节点，但 Rich 阶段列表拥有独立折叠状态。点击 Operation 或 Stage 的内容区域表示打开详情；展开/收缩使用独立按钮，不能让同一个点击动作同时承担导航与折叠。桌面端选择详情时若工作区已折叠，必须主动展开；移动端继续打开同一目标的 Sheet。

Stage 详情不是新的导航根。它始终可由 `runId + operationId` 找到父 Operation，工作区头部显示层级标题和“返回研究概览”，不新增 history store 或第四套详情状态。该模式融合 master `ActionView` 的可专注详情、`FilePreview` 的可逆导航和 `ActionPanel` 的自然跟随，但不复制其按工具名、MIME 或原始 JSON 分支的协议实现。

### 12. Rich 来源链接属于版本化 adapter 的受控视图

Java `deep_search.*.v1` presentation 已为搜索、选源、抓取和证据提供受控来源身份。前端 adapter 在精确匹配 `presentation.kind + presentationSchemaVersion` 后，可将来源投影为 `label/value/href` 视图；`href` 必须再次验证为 `http` 或 `https`，使用新窗口与 `noopener noreferrer` 打开。任意字符串、原始 Tool Result JSON 和未知 presentation 均不得成为链接。

来源链接属于 Rich 过程详情，不替代 Artifact 文件交付，也不允许 Artifact Renderer 读取 Rich presentation。展示层可以为稳定 kind 提供搜索来源、抓取状态和证据出处等专属排版，但不得为每个工具预建空壳 Renderer。

### 13. 动态体验表达原位状态变化而非新增日志

新的 Operation 或 Stage 应在原位置平滑出现或更新，当前动作具有清晰但克制的运行反馈，完成后降低视觉重量。运行中摘要至少表达当前动作、已完成工具数和累计阶段；终态摘要表达真实结果与数量。动画只作用于 opacity、transform、颜色等不会造成布局跳动的属性，并遵守 `prefers-reduced-motion`。

会话自动跟随继续复用既有“用户上翻后停止抢滚动”的语义；详情自动打开只发生在用户点击目标时，不因后台新事件强制展开已被用户折叠的工作区。

### 14. 右侧区域升级为拥有一级视图的 Runtime Workbench

现有工作区只根据单个 `RuntimeWorkspaceTarget` 显示详情，用户无法稳定区分“观察当前运行”与“查看本次交付文件”。桌面端增加轻量 `RuntimeWorkspaceView = activity | files`，它只表示工作区当前一级视图，不复制 Operation、Stage、Artifact 或正文数据。现有 `RuntimeWorkspaceTarget` 仍是唯一详情身份，选择状态继续从 reducer 与 Operation Projector 派生。

`activity` 负责当前 Operation、Rich Stage、来源、证据、终态与限制；`files` 负责当前 Session/Run 的公开 ArtifactReference 列表、访问状态和预览/下载入口。文件正文仍由既有 Artifact Reader 在用户动作后获取，工作台不得读取 storage locator 或建立第二个文件内容 store。

### 15. 自动跟随必须覆盖最新 Operation 与最新 Rich Stage

自动跟随模式下，新的 `TOOL_STARTED` 选择最新 Operation；同一 Rich Operation 新增或更新可展示 Stage 时，动态视图选择该 Operation 的最新有效 Stage，使用户在右侧能够看到研究从搜索、选源、抓取到证据核验的真实推进。用户点击任意历史 Operation、Stage 或 Artifact 后进入 pinned 模式，新事件只更新底层投影，不抢占当前目标。

工作区提供明确的“跟随最新”操作。恢复后立即选择当前 Run 最新可展示目标；目标失效、Run 切换或 Replay 重建时使用同一确定性选择函数。后台自动更新不得主动展开用户已折叠的桌面工作区，但用户点击主对话目标必须展开并切换到相应一级视图。

### 16. 桌面 Stage 使用平面导航，移动端保留层级返回

桌面动态视图在同一壳层中展示 Operation 概览、阶段导航和当前阶段内容。用户切换 Stage 时只替换内容区，不离开工作台、不要求先返回父 Operation；Operation 概览作为稳定入口，可用于查看总体状态、结果、限制和关联 Artifact。

移动端空间有限，继续使用近全屏 Sheet 与“返回研究概览”的层级导航。两种布局共享同一 target 和选择动作，不建立桌面专属导航 store；差异只属于响应式呈现。

### 17. DeepSearch 工作台按稳定业务层级组织信息

DeepSearch 动态视图按已注册 presentation 组织为查询与计划、搜索候选、选源理由、抓取结果、证据、研究结果与限制。来源链接只来自 adapter 已校验的 `http/https` 字段，抓取失败和证据不足必须与成功来源同样可见；`researchOutcome`、`stopReason` 和 limitations 在终态概览中使用面向用户的受控文案表达。

本阶段不把 Java LLM Response 重命名为真正的“分析与推理”，也不新增 Token/文本流式协议。这些已确认问题继续记录在下一独立 Fix 阶段，避免工作台 UI 对并不存在的后端语义作出虚假承诺。

## Risks / Trade-offs

- [普通工具从一次写入改为两阶段更新，异常分支可能遗留 RUNNING] -> 所有成功、业务失败、工具不存在与执行异常共享唯一 finish 路径；测试终态 Run 中的悬挂 Invocation，并让 Replay 如实标记不完整。
- [Live 开始事件和终态事件发布顺序受异常影响] -> 两者都只在对应 Ledger 写入成功后发布，以 invocation ID 聚合；前端兼容缺失开始或重复事件但不伪造事实。
- [Operation 投影可能成为第二套业务状态] -> 保持纯函数、无持久化、无网络访问，输入仅为 reducer 中的安全事件与 ArtifactReference。
- [Rich 阶段合并会隐藏有价值历史] -> 合并策略由版本化 presentation adapter 明确声明；append 模式保留受控历史，replace 模式仍可在详情中保留最后更新时间和来源事件身份。
- [旧工作区清理可能影响当前页面] -> 先建立组件和状态职责清单，再逐入口替换；使用组件测试和真实 History Replay 验证无双重 store。
- [双栏与 Reader 组合导致窄屏重叠] -> 使用明确 grid/minmax、固定操作尺寸、移动 Sheet 和 320px 边界测试，不按 viewport 连续缩放字号。
- [视觉工作耗时掩盖后端规模] -> 后端第一拍独立停点和独立测试报告，未经用户批准不进入任何前端任务。
- [范围重新膨胀到 DeepSearch 或文件存储] -> handoff 明确记录阶段外发现，测试复用已有 S3 Artifact，不重新部署 MinIO或执行耗时研究任务。
- [折叠状态与详情选择混在一起，导致点击不可预测] -> Run 过程组、Rich 阶段列表和工作区选择分别持有轻量 UI 状态，内容点击只导航，Chevron 按钮只折叠。
- [来源 URL 重新引入协议泄露或钓鱼链接] -> 只消费已注册 presentation 的受控 URL，并在 adapter 中限制 `http/https`；未知字段不渲染为链接。
- [自动跟随最新 Stage 与用户固定状态互相抢占] -> 选择 reducer 明确区分 follow/pinned，只有显式恢复、Run 切换或目标失效能够离开 pinned；所有 Live/Replay 更新复用同一纯选择函数。
- [动态与文件视图形成第二套运行或文件状态] -> 一级视图只保存 `activity/files`，Operation、Stage、Artifact 和正文仍分别来自既有 Projector、公开引用与 Content Gateway。

## Migration Plan

1. 第一拍先补 Tool Invocation 生命周期与 `TOOL_STARTED`，更新普通工具执行路径和定向测试。
2. 更新 Replay 投影与组装，验证普通工具、Rich Tool、历史数据、失败和部分成功的 Live/Replay 一致性。
3. 生成后端审查 handoff 并停止，等待用户审核；未批准时不得执行以下步骤。
4. 第二拍增加前端 RuntimeOperation 投影与适配器 Registry，先用单元测试证明 Live/Replay 等价聚合。
5. 收敛 Conversation、Timeline、Detail 与 Workspace，接入右侧弹性区域和移动 Sheet。
6. 优化 Artifact 文件卡、Reader 和 Markdown，完成桌面、移动、320px 与真实 S3 Artifact E2E。
7. 更新第四阶段 release handoff，等待用户最终效果确认；不自动提交或推送分支。

回滚时可分别还原前端工作区/样式和后端新增开始事件。后端未新增表或迁移；旧的一次性 `recordToolCall` 兼容入口在本阶段保留，因此紧急回滚不需要数据转换。已经写入的两阶段 Tool Invocation 仍符合现有 Ledger 字段。

## Open Questions

- 详情工作区的最终默认宽度、视觉密度和折叠入口以第二拍真实桌面/移动截图由用户确认；这不影响后端合同和 Operation 模型。
- 首批只为当前稳定 Rich presentation kind 提供适配器，后续 Rich Tool 必须在自身版本中证明产品价值后再注册，不在本阶段预留空壳 Renderer。
