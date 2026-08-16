## 1. 第一拍准备：后端职责与基线

- [x] 1.1 审计 `DefaultToolRunner`、`LedgerFactService`、`LedgerRecordingService`、Runtime Event Mapper/Publisher、Replay Projector/Mapper/Assembler 的真实调用链，形成文件职责与预期改动清单
- [x] 1.2 审计 Tool Invocation Repository 的保存、更新、幂等和历史读取语义，确认普通工具改为两阶段生命周期不需要新增表或迁移
- [x] 1.3 运行普通工具 Ledger、Runtime Event 与 History Replay 现有定向测试，记录后端修改前基线和既有失败

## 2. 第一拍实现：工具生命周期与安全投影

- [x] 2.1 新增 `TOOL_STARTED` 事件类型和职责明确的普通 Java `ToolStartedPayload`，限定稳定身份、RUNNING 状态与受控参数摘要字段
- [x] 2.2 为 `RuntimeEventMapper` 增加只接受已持久化 Invocation 的开始事件映射，并补齐字段裁剪、空值和内部信息泄露测试
- [x] 2.3 泛化 `LedgerFactService.startToolInvocation` 的持久化后发布职责，保持 `finishToolInvocation` 的终态持久化后发布和旧 `recordToolCall` 兼容边界
- [x] 2.4 重构 `DefaultToolRunner` 正式路径，使已注册工具成功、部分成功、业务失败和执行异常都开始并完成同一 Invocation，Artifact 在终态 Invocation 上登记且 observation 顺序不退化
- [x] 2.5 为工具不存在、开始持久化失败、结果归一化失败和终态更新异常建立受控处理与回归，禁止同一调用出现重复 Ledger 或伪开始事件
- [x] 2.6 扩展受控 `ToolReplayEntry` 与 `DefaultToolReplayProjector`，提供开始/结束时间和真实终态语义，但不暴露完整 request/response payload
- [x] 2.7 调整 `RuntimeReplayEventMapper` 与 `RuntimeReplayAssembler`，按同一 invocation 输出 Started -> Rich Progress -> Result，保留部分成功并对悬挂 RUNNING Invocation 如实标记不完整
- [x] 2.8 将本次必然触及的 `DefaultToolRunner.ToolPayloadView` 和 `DeepSearchRuntimeReplayProjection` 从 Java `record` 改为职责明确的普通类，不扩张到无关文件
- [x] 2.9 补充普通工具与 DeepSearch 的 Live 生命周期、事件顺序、同一 invocation 更新、Artifact 关联、未知/旧历史兼容和确定性 Replay 测试

## 3. 第一拍验收：后端审核硬停点

- [x] 3.1 运行 Ledger、默认 Tool Runner、Runtime Event、History Replay、DeepSearch Runtime Replay 与 Artifact 关联的后端定向测试，保存通过数和失败详情
- [x] 3.2 运行受影响 Maven 模块测试与后端 package，确认没有引入数据库迁移、循环依赖、Spring 注入歧义或协议泄露
- [x] 3.3 审查后端 diff 的类数量、接口数量、命名与调用方向，删除重复转发、相似责任对象和无价值抽象，并补回相应测试
- [x] 3.4 新建第四阶段 release handoff，分别记录已验证完成事实、本阶段未完成任务及完成条件、阶段外发现问题、已修复且不重复挂账的中间故障，并附后端文件职责与调用流程
- [x] 3.5 向用户报告第一拍后端改动、测试证据和审查入口后立即停止；此项只能在用户明确审核批准后勾选，批准前不得开始任何 4.x 及后续前端任务

## 4. 第二拍实现：RuntimeOperation 聚合模型

- [x] 4.1 更新前端 Runtime Event 类型与 reducer 校验以安全接收 `TOOL_STARTED`，保持 reducer 只保存原始事实和公开 ArtifactReference
- [x] 4.2 建立纯函数 RuntimeOperation Projector，按 `toolInvocationId` 聚合 started、progress、result、artifactIds、真实状态和缺失起点标记
- [x] 4.3 建立按 `presentation.kind + presentationSchemaVersion` 注册的 Rich adapter，迁移现有 DeepSearch 展示并为各稳定内容形态声明 replace/append 合并策略
- [x] 4.4 实现未知 presentation、乱序到达、重复事件、缺少 started、Artifact 晚到和终态后事件的受控投影规则，不输出原始 JSON
- [x] 4.5 使用相同 Projector 覆盖 Live SSE 与 History Replay，并补齐 Operation 身份、状态、阶段顺序、Artifact 去重和等价回放单元测试
- [x] 4.6 若前端落地证明既定 `TOOL_STARTED` 合同缺少不可替代字段，只做最小 Mapper/Payload 后端微调并单列测试与说明，不修改 Ledger 或扩张领域范围

## 5. 第二拍实现：主过程区与右侧弹性工作区

- [x] 5.1 审计 `ConversationStream`、`AppShell`、`CurrentRunWorkspace`、`RunTimeline`、`EventDetailPanel` 与真实 `App.tsx`，确定复用、迁移、替换和删除清单，禁止保留第三套详情状态
- [x] 5.2 将主对话过程展示改为紧凑普通工具操作行、Rich Tool 聚合过程卡和唯一正式 Artifact 交付卡，支持过程折叠且不重复平铺 Progress
- [x] 5.3 实现统一 `RuntimeWorkspaceTarget` 与选择状态，支持默认跟随最新 Operation、用户固定历史目标、恢复跟随、Run 切换和目标失效回退
- [x] 5.4 实现普通工具详情、Rich 阶段详情和 Artifact 摘要详情，分别消费安全通用字段、versioned presentation 与公开 ArtifactReference
- [x] 5.5 接入桌面右侧工作区的受控宽度、拖拽、折叠和详情专注模式，使用稳定 grid/minmax 与固定图标按钮尺寸避免布局跳动
- [x] 5.6 接入移动和窄屏近全屏详情 Sheet，保证关闭、返回、预览、下载、焦点恢复和会话滚动恢复
- [x] 5.7 删除或收敛旧 Demo Runtime Console 中已被真实工作台替代的重复状态、组件和文案，确保 Live 与 History 只有一个产品入口
- [x] 5.8 补充主过程区、选择跟随/固定、桌面拖拽折叠、移动 Sheet、未知详情和安全字段边界的组件测试

## 6. 第二拍实现：Artifact 阅读体验

- [x] 6.1 优化 Live、最终交付和 Replay 共用文件卡的信息层级、访问状态、来源元信息及带 tooltip 的预览/下载图标操作
- [x] 6.2 优化 Reader 头部、遮罩、稳定壳层、唯一正文滚动根、长文件名和 Loading/Forbidden/Not Found/Unavailable/Network Error 状态
- [x] 6.3 在 `document` 作用域完善 Markdown 标题、段落、列表、引用、链接、分隔线、行内代码、代码块、复制和 GFM 表格排版，不影响 answer/compact 变体
- [x] 6.4 完善桌面目录与移动折叠目录、长标题换行、宽表格/代码局部滚动、远程图片安全占位和 320px 边界
- [x] 6.5 增加稳定复杂 Markdown fixture，并补齐文件卡、Reader、SafeMarkdown、Renderer Registry、未知版本和关闭恢复测试

## 7. 第二拍验收与阶段交接

- [x] 7.1 运行前端全量 Vitest、ESLint、TypeScript/Vite build，并运行受影响后端回归，确认前端阶段的最小后端微调没有破坏 Live/Replay
- [x] 7.2 使用稳定 fixture 完成桌面、移动和 320px Playwright，等待动画、字体和布局稳定后检查边界、重叠、横向溢出、Console、失败资源、选择与关闭恢复
- [x] 7.3 复用已有真实 S3 Artifact 验证工作区选择、Reader 预览和下载，不重新执行耗时 DeepSearch、不修改 MinIO 数据、不把镜像 digest 或部署环境列为阻塞
- [x] 7.4 更新第四阶段 release handoff 的四类状态，并单列第一拍后端审核结论、第二拍前端改动和任何前端阶段后端微调
- [x] 7.5 向用户提供真实截图、操作路径、代码职责和完整验证结果后停止，等待用户体验验收；未经用户明确批准不得提交、推送或归档 `-04` 分支

## 8. 用户体验审核整改：过程密度、详情导航与 Rich 内容

- [x] 8.1 记录本轮体验审核未通过的问题，并对比 master 的 ActionView、ActionPanel、FilePreview 与 BrowserList，明确可融合的交互模式和禁止照搬的协议模式
- [x] 8.2 重构工作区打开语义：桌面点击详情目标时自动展开已折叠工作区，移动打开 Sheet，并保持选中反馈和焦点行为稳定
- [x] 8.3 为 Stage 详情增加返回父 Operation 的层级标题与明确操作，桌面和移动共用且不引入平行详情 store
- [x] 8.4 将同一 Run 的工具调用收敛为可折叠执行过程组，运行中默认展开、终态默认收缩，并用紧凑时间线承载多次普通工具调用
- [x] 8.5 为 Rich Operation 增加独立阶段折叠，区分展开过程与打开详情，并展示当前阶段、阶段数量和真实终态
- [x] 8.6 扩展 versioned Rich adapter 的受控来源模型，安全展示可点击的搜索、选源、抓取和证据 URL，不泄露原始 JSON
- [x] 8.7 优化运行中状态更新、进入/完成动效、文字层级、按钮尺寸、选中反馈和 reduced-motion，避免动态内容造成布局跳动
- [x] 8.8 补齐自动展开、Stage 返回、过程组折叠、Rich 折叠、可点击来源、Live 更新和移动焦点的组件测试
- [x] 8.9 使用多工具与 DeepSearch 稳定 fixture 完成桌面、移动和 320px Playwright，重点检查信息密度、详情导航、动态更新和来源跳转
- [x] 8.10 更新第四阶段交接四类状态并再次停止等待用户体验审核；未经批准仍不得提交、推送或归档

## 9. Runtime Workbench 收口：动态、文件与连续导航

- [x] 9.1 记录第二次体验审核与 master 右侧工作区差距，明确融合“动态 / 文件、自然跟随、平面阶段导航”的交互结构，并保持 versioned presentation、Artifact preview 与后端权威协议边界
- [x] 9.2 建立 `activity/files` 一级视图模型并复用唯一 `RuntimeWorkspaceTarget`，补齐 Run 切换、视图切换、目标失效和移动 Sheet 的确定性状态规则
- [x] 9.3 扩展自动跟随：动态视图跟随最新 Operation 与最新可展示 Rich Stage，用户手动选择后固定，并提供一键恢复跟随最新和新活动提示
- [x] 9.4 重构桌面动态工作区为 Operation 概览、阶段导航和当前阶段内容的平面布局，移动端保留返回父 Operation 的层级导航且不新增导航 store
- [x] 9.5 实现文件一级视图，按当前 Session/Run 聚合去重 ArtifactReference、访问状态和关联 Operation，并复用现有 Artifact Reader、Preview 与 Download
- [x] 9.6 完成主对话普通工具、DeepSearch、Stage 与 Artifact 到工作区一级视图和精确目标的联动，点击时主动展开桌面工作区或打开移动 Sheet
- [x] 9.7 优化 DeepSearch 动态信息层级，清晰展示查询、搜索候选、选源理由、抓取成败、证据、来源链接、研究结果、stop reason 与 limitations
- [x] 9.8 补齐一级视图、follow/pinned、最新 Stage、桌面平面导航、文件聚合、目标联动和 Live/Replay 等价行为的 Projector、Hook 与组件测试
- [x] 9.9 运行前端全量 Vitest、ESLint、TypeScript/Vite build，并使用桌面、移动和 320px Playwright 验证动态/文件切换、自动跟随、固定恢复、阶段导航、Artifact Reader 与来源链接
- [x] 9.10 更新第四阶段 release handoff 的四类状态，附真实截图、操作路径、验证证据与阶段外 Fix 清单后停止，等待用户体验验收；未经批准不得勾选 7.5、提交、推送或归档
