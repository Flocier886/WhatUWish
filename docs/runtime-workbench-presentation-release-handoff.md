# Runtime Workbench Presentation 第四阶段交接

> **当前状态：2026-08-16，第一拍后端已通过用户代码审核；第二拍第一次前端体验审核未通过，用户指出过程卡堆叠、工作区不主动打开、Stage 无法返回、动态状态死板和来源不可点击。上述问题已在同一变更内完成整改与稳定浏览器验收，前后端保持运行，等待第二次用户体验审核。**
>
> 本文对应 OpenSpec 变更 `productize-runtime-workbench-presentation`。当前分支为
> `codex/260806-flocier-artifact-delivery-ui-productization-04`，尚未提交、推送或归档。

## 1. 阶段目的与最终职责链

第四阶段解决两类产品问题：普通工具此前没有可展示的开始事实；前端又把 Rich Tool 的每条 Progress、普通
Tool Result 和 Artifact 当作同级日志卡串行平铺，缺少稳定的过程聚合和专注详情空间。

当前职责链为：

```text
后端权威事实
  -> Tool Invocation Ledger
  -> TOOL_STARTED / TOOL_PROGRESS / TOOL_RESULT / ARTIFACT_CREATED
  -> Live SSE 与 History Replay 使用同一 Runtime Event v1

前端事实与展示
  -> Runtime reducer：只保存已校验原始事件和公开 ArtifactReference
  -> RuntimeOperation Projector：按 toolInvocationId 纯函数聚合
  -> Rich Adapter Registry：只按 presentation.kind + schemaVersion 解释阶段
  -> ConversationStream：普通工具紧凑行 / Rich Tool 单张聚合卡 / 正式 Artifact 文件卡
  -> RuntimeWorkspaceTarget：唯一 Operation / Stage / Artifact 详情选择状态
  -> 桌面右侧工作区或移动近全屏 Sheet

Artifact 正文
  -> 正式 Artifact 文件卡
  -> ArtifactPreviewDialog
  -> Artifact Renderer Registry：只按 preview.kind + preview.schemaVersion
  -> Markdown Reader
```

Reducer 不保存 `RuntimeOperation` 或用户选择状态；工作区不读取 Ledger、数据库、Artifact locator 或正文；
Artifact Reader 不读取工具名、MIME、扩展名或 Rich presentation 猜测 Renderer。

## 2. 已验证的完成事实

### 2.1 第一拍后端已审核通过

- 普通工具正式路径已拥有同一 Invocation 的 `RUNNING -> 真实终态` 两阶段生命周期，并在持久化成功后分别
  发布 `TOOL_STARTED` 与 `TOOL_RESULT`。
- Started 使用普通 Java 类 `ToolStartedPayload`，没有新增 Java `record`；只包含稳定身份、状态、关联方式和
  受控参数摘要。
- 成功、部分成功、业务失败、未知工具和异常均更新同一 Invocation；终态失败不发布伪 Result、不登记
  Artifact。
- History Replay 按 Started -> optional Rich Progress -> Result 重建同一 Invocation；悬挂 RUNNING 不伪造
  Result，`PARTIAL_SUCCESS` 不再错误归一化为失败。
- 用户已完成第一拍代码审核并明确批准第二拍，因此 OpenSpec `3.5` 已完成。

后端第一拍详细文件职责和异常语义仍以本文件历史版本对应代码为准；第二拍没有再修改 Java 生产代码。

### 2.2 RuntimeOperation 是唯一工具展示投影

- `RuntimeEventApiDataSource` 与 reducer 安全接收 `TOOL_STARTED`；reducer 对 Started 进行字段白名单清洗，
  无效状态或身份只产生受控 issue，不保存扩展字段。
- `projectRuntimeOperations` 按 `toolInvocationId` 聚合 Started、Progress、Result、Artifact 关联和真实终态，
  Live 与 Replay 调用相同纯函数。
- 旧历史缺 Started 时保留 `lifecycleStartMissing=true`，不猜测 `startedAt`；乱序、重复 event、Artifact 晚到、
  终态后 Progress 和 Artifact ID 去重均有确定性规则。
- Rich adapter 只以 `presentationKind + presentationSchemaVersion` 精确注册首批 DeepSearch 协议，并为各 slot
  声明 `replace` 或 `append`；不按 `toolName` 解析 JSON。
- 未知 kind/version 仍保留阶段存在性，但只显示“该过程详情暂不可展示”，不会输出 `presentationData`、
  raw JSON、`storageKey`、`storageRef` 或正文。
- `deep_search.artifact.v1` 只保留为过程阶段；唯一正式文件交付仍来自 `ARTIFACT_CREATED`。

### 2.3 主过程区与详情工作区完成产品化

- 普通工具显示为紧凑操作行；Rich Tool 的多个 Progress 聚合为一张过程卡和内部阶段，不再同级多卡平铺。
- `run-presentation` 已做减法，只负责回答文本、运行阶段和推理计数，不再生成第二套 Tool/Artifact Activity。
- `App` 持有唯一 `RuntimeWorkspaceTarget`：默认跟随当前会话最新 Operation；用户点击历史 Operation、Stage 或
  Artifact 后进入固定模式，新事件不抢占；恢复跟随后回到最新；会话切换和目标失效有确定性重置。
- 桌面工作区支持 320–620px 受控宽度、拖拽、折叠和详情专注模式；宽度仅保存在 `sessionStorage`，不进入
  Runtime 权威状态。
- 移动和窄屏使用同一详情内容的近全屏 Sheet；Sheet 内切换阶段不会覆盖最初触发器，关闭时由 Radix
  `onCloseAutoFocus` 恢复主过程焦点。
- Operation 详情只展示通用安全字段与 observation；Stage 详情只展示 versioned adapter view；Artifact
  详情只展示公开元数据和受控下载入口，不默认加载正文。
- 旧 `AppShell -> CurrentRunWorkspace -> RunTimeline/EventDetailPanel` 平行 Demo 产品链及专属测试已删除；
  Live 与 History 只剩真实 `App -> ConversationStream -> RuntimeWorkspace` 入口。

### 2.4 Artifact 文件卡与 Reader 阅读体验完成

- Live、最终交付和 Replay 继续共用同一文件卡；文件身份、访问状态、类型、大小、来源、能力文案和固定图标
  操作拥有稳定区域，长文件名可控换行。
- 文件卡详情、预览和下载职责分开：详情进入工作区，预览进入既有 Reader，下载使用受控文件服务 URL。
- Reader 保持唯一正文滚动根，强化了头部、遮罩、长文件名、类型/大小和既有 Loading、Forbidden、
  Not Found、Unavailable、Network Error 状态；关闭仍释放正文并恢复文件卡焦点和会话滚动位置。
- `document` 作用域完善标题、段落、嵌套列表、引用、链接、分隔线、行内代码、代码块、复制和 GFM 表格；
  未改变 `answer` 或 `compact` 变体。
- 桌面目录与移动折叠目录继续共用 Reader scroll root；宽表格和代码只局部横向滚动；远程图片不自动加载，
  只显示安全占位和显式地址入口。
- 新增稳定复杂 Markdown fixture，覆盖长标题、嵌套列表、引用、代码、宽表和远程图片；320px 浏览器验收确认
  页面没有横向溢出。

### 2.5 第二拍后端微调

**无。** 既定 `TOOL_STARTED` Payload/Mapper 已提供前端聚合所需全部不可替代字段；第二拍没有修改 Java
Payload、Mapper、Ledger、Repository、数据库迁移或任何后端生产代码。前端 HTTP Gateway 仅补齐了
`TOOL_STARTED` 事件类型白名单。

### 2.6 第一次体验审核整改已实现

- 同一 Run 的所有工具调用现在收敛为一个执行过程组，不再形成多个同尺寸卡片；运行中默认展开，终态默认
  收缩为调用数量和完成/部分完成/失败摘要，用户手动展开或收缩只保留在组件 UI 状态。
- 组内普通工具使用紧凑时间线；常见工具身份显示为“读取技能资料”“搜索内容”等用户动作，但底层
  `toolName` 和 RuntimeOperation 事实未改变。
- Rich Operation 是时间线重点节点，阶段列表拥有独立折叠按钮；点击 Rich 内容只打开 Operation 详情，点击
  阶段只打开 Stage 详情，折叠动作不会意外导航。
- 用户点击任何 Operation、Stage 或 Artifact 时，桌面端会主动展开已折叠工作区；移动端继续打开同一 target
  的近全屏 Sheet。后台自动跟随不会强制展开用户主动折叠的工作区。
- Stage 详情由已有 `runId + operationId` 派生父 Operation，并提供“返回研究概览”；桌面和移动共用同一
  target 与详情组件，不新增 history stack 或平行 store。
- `deep_search.search_results/source_selection/fetch_results/evidence_summary.v1@1` 的来源 URL 由 versioned adapter
  投影为受控链接。前端再次限制 `http/https`，使用 `_blank + noopener noreferrer`；任意文本、未知版本和
  原始 JSON 不会成为链接。
- 运行中过程组通过当前节点、已调用工具数、阶段数和轻量原位过渡表达进度；完成节点降低视觉重量，所有
  动画遵守 `prefers-reduced-motion`。会话仍复用既有“用户上翻后停止自动跟随”机制。
- master 仅用于融合 `ActionView` 的可专注详情、`FilePreview` 的可逆导航、`BrowserList` 的来源可扫读和
  `ActionPanel` 的自然跟随；没有复制其按工具名、MIME 或原始 Tool Result JSON 分支的协议模式。

### 2.7 第二次体验审核后的 Runtime Workbench 收口已实现

- 右侧区域从单目标详情检查器升级为拥有“动态 / 文件”一级视图的 Runtime Workbench；一级视图只保存
  `activity/files`，仍复用唯一 `RuntimeWorkspaceTarget`，没有复制 Operation、Artifact 或正文状态。
- 自动跟随不再只停在最新 Operation：Rich Tool 新增已注册 Stage 时，动态视图会跟随到最新可展示 Stage；
  用户点击历史 Operation、Stage 或 Artifact 后进入 pinned，新事件不抢占，一键“跟随最新”恢复实时目标。
- 桌面 DeepSearch 使用“研究概览 + 阶段导航 + 当前阶段内容”的平面结构，切换阶段不再进入必须返回的
  独立页面；移动端继续保留近全屏 Sheet 和“返回研究概览”的层级动作，两端共用同一 target。
- 文件视图按当前会话 Run 聚合去重公开 ArtifactReference，复用既有文件卡、Preview Dialog、Content
  Gateway、Renderer Registry 与 Download；没有读取 `storageKey`、`storageRef` 或默认加载正文。
- DeepSearch `completed.v1@1` 已展示受控的研究结果、证据数量、完成原因和 limitations；通用阶段代码映射
  为用户可理解的研究阶段名，搜索、选源、抓取和证据来源仍只由 versioned adapter 输出安全链接。
- 主对话工具、DeepSearch、Stage 和 Artifact 点击会主动打开正确一级视图与精确目标；文件视图存在新活动
  时显示提示，但不会强制切走用户正在查看的文件。
- 桌面截图检查发现 Composer 曾横跨工作台并遮挡底部内容；现已把 Composer 收回主对话列，工作台拥有
  独立完整高度和滚动根，并增加 Playwright 几何断言防止回归。

## 3. 验证证据

### 3.1 前端自动化

- 全量 Vitest：`23` 个测试文件、`107/107` 通过。
- ESLint：`eslint . --max-warnings=0` 通过，零 warning、零 error。
- TypeScript/Vite production build：通过，`1936` 个模块完成构建。
- RuntimeOperation、Reducer、Gateway、Conversation、Workspace、selection hook、Artifact 卡、Reader、
  SafeMarkdown 和 Renderer Registry 均有定向测试。
- OpenSpec：`openspec validate productize-runtime-workbench-presentation --strict` 通过。
- `git diff --check` 通过；只有 Windows 工作树既有 LF/CRLF 提示。

### 3.2 稳定 Playwright

使用正式 HTTP Runtime DTO 的浏览器路由 fixture，不绕过 Gateway、Reducer 或 Projector，也不执行真实
DeepSearch、Java 后端或 MinIO 写入：

- Desktop Chrome：3 次工具调用收敛为一个过程组、默认跟随最新 Rich Stage、动态/文件一级视图、
  follow/pinned 与恢复、平面阶段导航、DeepSearch outcome/stop reason/limitations、受控来源链接、文件预览入口、
  拖拽、折叠、专注和 Composer 不遮挡工作台的几何断言通过。
- Mobile Chrome，320x760：近全屏 Stage Sheet、Stage 返回父 Operation、来源链接、Sheet 内 target 切换、关闭焦点恢复、Artifact Reader、移动
  目录、宽表局部滚动和页面无横向溢出通过。
- 条件化项目结果为 `2 passed / 2 skipped`：桌面场景只在 desktop project 执行，移动场景只在 mobile
  project 执行；不是功能跳过。
- 浏览器使用本机系统 Chrome，因为 Playwright 自带 Chromium 缓存版本缺失；没有下载或修改浏览器环境。

截图：

```text
frontend/test-results/runtime-workbench-桌面聚合-Operation-并支持固定、恢复跟随、折叠和专注-desktop/desktop-runtime-workbench.png
frontend/test-results/runtime-workbench-桌面聚合-Operation-并支持固定、恢复跟随、折叠和专注-desktop/desktop-runtime-files.png
frontend/test-results/runtime-workbench-移动与-320px-使用近全屏-Sheet-且-Reader-无页面横向溢出-mobile/mobile-runtime-stage.png
frontend/test-results/runtime-workbench-移动与-320px-使用近全屏-Sheet-且-Reader-无页面横向溢出-mobile/mobile-320-runtime-reader.png
```

### 3.3 后端回归

第二拍完成后重新执行第一拍精确回归：

- Ledger、Default Tool Runner、Runtime Event、DeepSearch 与 Artifact 关联：`48/48`；
- Runtime Replay Mapper 与 History Query：`16/16`；
- 合计 `64/64`，失败 `0`、错误 `0`、跳过 `0`。

命令显式使用 `-DskipTests=false` 覆盖 App POM 的默认跳过配置；一次未覆盖该属性的 `BUILD SUCCESS` 没有
被误计为测试证据。Maven 仍报告既有全局 settings 非法标签 warning，不影响本次真实测试结果。

## 4. 属于本阶段但尚未完成的任务及条件

### 4.1 当前无未完成任务

第一次和第二次用户体验审核提出的实现问题已分别通过 `8.1–8.10` 与 `9.1–9.10` 收口。用户已在最终
体验审核中明确批准第四阶段作为 `-04` 提交，OpenSpec `7.5` 已完成。本阶段当前没有仍需开发或验证的任务；
允许创建并推送 `-04` 远程分支，但 `master` 合并仍由用户在本地执行，本交接不自动归档 OpenSpec。

## 5. 真实 S3 Artifact 只读验收事实

本轮复用以下已有对象，没有重新执行 DeepSearch 或写入 MinIO：

```text
sessionId: s3-reader-e2e-18a9343cb0a64ff0a66e10c97ae2e045
runId: 6cd32b32-4769-48ad-9af1-0df86166010e
artifactId: 4baae70c98644aee87144e4edb75ba74
name: artifact-reader-e2e.md
```

- `application-dev.yml` 已配置本地 MinIO 的 Java 读取 Backend；迁移命令仍关闭，Python 写入策略未改变。
- 八模块 Maven package 成功，新 dev 配置进入可执行 JAR；Java 以 `dev` profile 在 `8091` 启动成功。
- History API、实时 metadata 和 preview 均返回 200；实时状态为 `AVAILABLE`，preview/download capability 均为真。
- preview 正文与既有对象一致；验收没有创建、修改、迁移或删除 Artifact。
- 真实 Playwright 使用系统 Chrome，Desktop 与 Mobile 合计 `2/2` 通过，用时 `7.2s`。
- 浏览器实际验证历史会话、文件卡、桌面右侧 Artifact 工作区、移动详情 Sheet、详情关闭焦点恢复、Reader、
  Markdown 标题与引用、表格、目录跳转、代码复制、下载文件名、Reader 关闭焦点恢复、会话滚动恢复、重复
  预览、动画结束、Console/失败资源和视口边界。
- `artifact-reader-real.spec.ts` 增加实时 metadata 预检，防止 Replay 的旧 `AVAILABLE` 快照掩盖当前物理存储不可用。

## 6. 执行中发现但不属于本阶段解决范围的问题

以下问题没有被第四阶段 UI 工作掩盖：

1. **DeepSearch 公网页面安全误判**：真实抓取仍可能被“非公网目标地址”安全检查拒绝；应在 DeepSearch
   专项诊断 DNS、重定向、代理或地址分类，不能直接移除 SSRF 防护。
2. **DeepSearch 缺少逐来源正文 Artifact**：当前内部抓取成功也不会自动为每个来源保存正文 Artifact；
   需要单独明确 source Artifact 的角色、可见性、Ledger、保留期与 evidence 关系。
3. **Replay `dataIncomplete` 产品语义**：既有无展示模型文本等事实仍可能令完整 Run 返回
   `dataIncomplete=true`；不能为了 UI 好看而在本阶段放宽判定。
4. **项目级明文开发配置**：真实产品部署前仍需迁移到环境变量或 Secret Provider，并轮换仍有效历史凭证。
5. **Maven 全局 settings 警告**：本机 Maven 全局配置仍报告 `Unrecognised tag: settings`；不在本阶段修改。
6. **Java LLM 输出仍是阻塞式且“分析与推理”语义不准确**：`LlmExecutor` / `ToolAskExecutor` 当前使用
   `chatModel.call`，没有 Token/文本流；前端又把所有 `LLM_RESPONSE` 计为“分析与推理”，其中可能包含空 Tool
   Call、工具后自然语言结论和最终 summary。该问题必须在下一独立 Fix 阶段通过正式展示事件与文案语义修复，
   本阶段没有伪造流式推理。
7. **DeepSearch 研究质量与抓取问题仍需专项处理**：Rich Stage 已确认可以实时通过 Python -> Java -> SSE
   到达前端，但公网 DNS/SSRF 误判会导致抓取失败，证据覆盖和最终结论质量也需要独立评测与诊断；本阶段只
   改善已存在事实的展示，不宣称解决检索质量。

## 7. 已修复且不应重复挂账的中间故障

- 前端类型加入 `TOOL_STARTED` 后，旧 Timeline 的穷举 switch 一度缺分支；该平行 Timeline 产品链随后整体
  删除，不再构成入口或遗留。
- HTTP Gateway 初次实现漏加 `TOOL_STARTED` 白名单，会在 reducer 前拒绝真实 Started；现已补齐并有历史
  映射回归。
- 最新工作区目标最初按 Run ID 数组尾部选择，但数组真实顺序为新到旧；现改为从头寻找首个最新 Run。
- 移动 Sheet 内切换 Stage 一度覆盖最初触发器，导致关闭后焦点无法回主过程；现只在 Sheet 首次打开时记录
  触发器，并在 Radix `onCloseAutoFocus` 生命周期恢复。
- Playwright 初次运行因自带 Chromium 缓存缺失未进入页面；现复用项目支持的系统 Chrome executable，
  环境故障不再作为产品失败或未完成任务。
- Maven 定向回归初次遗漏 `-DskipTests=false`，虽然构建成功但测试实际跳过；该结果没有计入证据，随后正确
  重跑并确认 `64/64`。
- 真实 S3 E2E 初次只根据 Replay 的历史 `AVAILABLE` 快照进入 Reader，文件服务实时返回 `UNAVAILABLE` 后仍
  等待正文标题 20 秒；现已增加实时 metadata 预检。随后在 dev profile 配置 S3 读取 Backend、重新打包并
  启动 Java，真实桌面与移动验收均通过，因此该中间故障不再挂账。
- 开发中的测试断言、漏 import、React 19 `useRef` 类型和 fixture 会话 ID 等临时故障均已修复并由最终全量
  测试覆盖，不进入后续待办。
- 第一次体验审核前，历史 Run 虽然聚合了 Operation，但 Rich 阶段永久展开、普通工具仍逐行形成卡片感，且
  点击详情不会恢复已折叠工作区；这些不是阶段外问题，已通过 Run 过程组、时间线和明确选择语义修复。
- Stage target 初次直接覆盖 Operation target 且没有返回入口，导致用户只能刷新；现由 Stage 自身的父
  Operation 身份提供返回导航，不再挂账。
- 前端 adapter 初次把后端已校验 URL 降级成 `domain || url` 文本，导致来源不可点击；现保留受控 href 并
  再次校验 scheme，不需要后端微调。
- 320px Playwright 初次依赖被响应式隐藏的“展开”文字组成按钮名称而超时；现使用稳定 `aria-label`，移动
  与桌面共享明确操作名称，最终浏览器场景已通过。
- 第二次收口的定向组件测试初次因桌面平面 Stage 导航同时显示导航摘要与正文摘要，旧 `getByText` 断言
  命中多个元素；测试已改为验证受控重复存在，不属于产品故障。
- 第二次 Playwright 初次因 Playwright 自带 Chromium 缓存缺失未进入页面；随后显式复用本机 Chrome，
  最终桌面、移动和 320px 场景通过，没有下载浏览器或把环境故障算作功能失败。
- 第二次桌面截图检查发现 Composer 横跨右侧工作台；该问题没有被自动化结果掩盖，现已将 Composer 迁入
  `runtime-conversation-pane`，并增加 Composer 右边界不得越过 Workspace 左边界的浏览器断言。

## 8. 代码职责与审核入口

| 文件/板块 | 唯一职责 |
| --- | --- |
| `domain/runtime/types.ts` | Runtime Event 与安全 Payload 类型，包含 `TOOL_STARTED` |
| `domain/runtime/event-reducer.ts` | 原始事件校验、去重、排序和公开 Artifact 清洗；不聚合 UI Operation |
| `domain/runtime/rich-presentation-adapter.ts` | `kind + schemaVersion` Registry 与受控 Rich View，不读取工具名 |
| `domain/runtime/runtime-operation-copy.ts` | RuntimeOperation 安全身份和协议状态的用户文案映射，不解析 payload |
| `domain/runtime/runtime-operation.ts` | Live/Replay 共用的纯 RuntimeOperation 聚合、状态和 Artifact 关联 |
| `conversation/run-presentation.ts` | 只投影回答文本、运行阶段和推理计数 |
| `conversation/RuntimeOperationList.tsx` | 普通操作行与 Rich 聚合过程卡；只发出 Workspace target |
| `runtime-workspace/runtime-workspace-target.ts` | 唯一 Operation/Stage/Artifact target 与轻量 `activity/files` 视图类型 |
| `runtime-workspace/useRuntimeWorkspaceSelection.ts` | 一级视图、最新 Stage 跟随、固定、恢复、会话重置、目标失效和移动触发焦点 |
| `runtime-workspace/RuntimeWorkspace.tsx` | 动态/文件工作台、桌面平面 Stage 导航、移动层级 Sheet、拖拽、折叠和专注 |
| `artifacts/ArtifactReference*` | 正式文件卡身份、状态、详情/预览/下载入口 |
| `ArtifactPreviewDialog` / Renderer / `SafeMarkdown` | 既有受控正文请求、精确 Renderer 与安全长文阅读 |
| `app/App.tsx` | 派生最新 Stage/Artifact 目标，组合唯一选择状态，并把 Composer 限定在主对话列 |

推荐审核顺序：

```text
types / event-reducer
-> rich-presentation-adapter
-> runtime-operation
-> RuntimeOperationList / ConversationStream
-> useRuntimeWorkspaceSelection / RuntimeWorkspace
-> ArtifactReference / Reader CSS
-> App
-> 对应测试与 runtime-workbench.spec.ts
```

## 9. 当前版本控制与 OpenSpec 状态

- OpenSpec `1.1–6.5` 已完成。
- `7.1` 前端全量与后端回归、`7.2` 稳定 fixture 浏览器验收、`7.3` 真实 S3 Artifact 验收和 `7.4` 交接均完成。
- 新增 `8.1–8.10` 如实记录第一次用户体验审核整改；这些实现与验证任务已完成。
- 新增 `9.1–9.10` 如实记录第二次体验审核后的 Runtime Workbench 收口；实现、测试和交接任务已完成。
- 用户已明确批准 `7.5`，当前进度为 `61/61`，第四阶段实现与验收任务全部完成。
- 本交接落盘后按用户批准创建并推送 `codex/260806-flocier-artifact-delivery-ui-productization-04`；不自动
  合并 `master`，不归档 OpenSpec，不纳入工作树其他用户/环境未跟踪文件。
