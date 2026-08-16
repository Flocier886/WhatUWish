## Why

当前前端虽然已经能够消费 Live Runtime Event、History Replay、Rich Tool presentation 与 Artifact 文件服务，但工具调用、过程阶段、终态和产物仍按原始事件逐条串行堆叠，普通工具在执行完成前又缺少可信的开始事实，导致用户难以判断 Agent 正在做什么、同一次工具调用进展到哪里以及应在哪里查看详细内容。第四阶段需要把已有运行事实组织成稳定、可回放、可选择的运行展示工作台，同时完成 Artifact 长文阅读体验的产品化，而不是继续增加日志式卡片。

## What Changes

- 为普通工具补充正式、可持久化且可回放的 `TOOL_STARTED` 生命周期事实，使 Live 与 Replay 都能表达同一 Tool Invocation 的 `RUNNING -> 终态`，同时保持 Rich Tool 既有 Progress/Result/Artifact 合同不变。
- 在前端 Runtime Event reducer 之上建立纯展示用 `RuntimeOperation` 投影，按稳定 `toolInvocationId` 聚合开始、过程、终态和关联 Artifact；原始事实仍由 reducer 保存，Live 与 Replay 复用同一聚合规则。
- 将主对话区从“所有事件使用同一种卡片平铺”调整为紧凑的运行过程展示：普通工具使用操作行，Rich Tool 使用阶段聚合卡，重复 Progress 原位更新或受控叠加，正式 Artifact 只保留一个主要交付入口。
- 建立右侧弹性详情工作区，支持选中普通工具、Rich Tool 阶段和 Artifact，默认跟随最新 Operation，用户手动查看历史节点后保持固定；桌面端支持拖拽、折叠和专注模式，移动端使用近全屏详情 Sheet。
- 收敛已有但未接入真实页面的 Timeline、Event Detail 与 Workspace 组件，复用有价值职责并删除或替换重复模型，禁止建立第三套详情状态。
- 保持 Renderer 合同分离：普通工具只展示安全通用字段；Rich Tool 只按 `presentation.kind + presentationSchemaVersion` 渲染；Artifact 只按 `preview.kind + preview.schemaVersion` 渲染。前端不得按工具名、MIME、扩展名或原始结果 JSON 猜测内容形态。
- 优化 Artifact 文件卡、Reader 壳层、Markdown 长文排版、复杂内容响应式行为和视觉 E2E 稳定性，使真实研究交付物在桌面、移动和窄屏下可舒适阅读。
- 在最终体验审核中继续收敛运行过程的信息密度与交互节奏：同一 Run 的工具调用组织为可折叠过程组，点击摘要即主动打开详情，Rich 阶段支持返回父 Operation，并以受控链接展示搜索、选源、抓取和证据来源。
- 将右侧区域从单目标详情检查器升级为 Runtime Workbench：桌面端提供明确的“动态 / 文件”一级视图，动态视图跟随当前 Operation 与最新 Rich Stage，文件视图聚合同一 Session/Run 的公开 Artifact 并复用既有 Reader；用户手动查看历史目标后保持固定，并可一键恢复跟随最新。
- 桌面端 Rich Stage 采用“阶段导航 + 当前阶段内容”的平面工作台结构，避免进入详情后必须返回父 Operation 的割裂感；移动端继续使用近全屏 Sheet 和明确返回父 Operation 的层级导航。
- 实施分为两拍：第一拍完成后端普通工具生命周期与 Live/Replay 投影后必须停止，提交后端职责说明、测试证据和审查清单，等待用户明确审核批准；第二拍才允许开发前端，前端落地期间仅允许为既定展示合同做必要的小范围后端微调，并单独说明。
- 本阶段不修复 DeepSearch 公网页面安全误判、不新增逐来源正文 Artifact、不调整 Replay `dataIncomplete` 语义、不开发第二个 Rich Tool，也不扩张对象存储、多租户、权限、配额或删除治理。

## Capabilities

### New Capabilities

- `tool-runtime-lifecycle-projection`: 普通工具开始与终态事实的持久化、Live 发布、History Replay 和安全展示投影。
- `runtime-operation-presentation`: 将原始运行事件聚合为稳定 Operation，并在主对话区以适合普通工具与 Rich Tool 的方式展示过程、状态和产物关系。
- `runtime-detail-workspace`: 桌面与移动端可选择、可固定、可调整的运行详情工作区，以及工具、阶段和 Artifact 的受控详情承载规则。
- `artifact-reading-experience`: Artifact 文件卡、Reader 壳层、Markdown 阅读层级、响应式行为与稳定视觉验收。

### Modified Capabilities

无。当前 `openspec/specs/` 没有可直接修改的主规格，本阶段以新增能力规格描述现有系统之上的产品化行为。

## Impact

- 后端主要涉及普通工具执行与 Ledger 生命周期、Runtime Event 类型与 Payload、Live Mapper、Replay Mapper/Assembler 及其定向测试；不重做 Ledger、Artifact、MinIO、File Service 或 Rich Tool 专属投影。
- 前端主要涉及 Runtime 类型与 reducer 上层投影、ConversationStream、Rich Tool presentation 适配、已有 Timeline/Detail/Workspace 的职责收敛、右侧弹性布局、Artifact 文件卡与 Reader/Markdown 样式。
- 本轮工作台收口预计只涉及前端视图模型、选择状态、RuntimeWorkspace、Operation/Stage/Artifact 联动和相应测试；只有现有 versioned presentation 缺少不可替代字段时才允许最小后端投影调整。
- 体验整改继续只修改展示投影与工作区交互；若现有 versioned presentation 已包含所需来源身份，不为 URL 展示扩张后端、Ledger 或 Artifact 合同。
- 公开协议新增版本化 `TOOL_STARTED` 事件；既有事件、Artifact Content API 与安全字段边界保持向后兼容。
- 不预期新增数据库表或前端持久业务数据；如现有 Tool Invocation Ledger 已能表达 `RUNNING`，优先复用同一行的开始与终态更新语义。
- Java 新增数据类型必须使用职责明确的普通类，不得新增 `record`。
- 第四阶段实现与测试完成后仍不得自动提交或推送 `-04` 分支，必须等待用户对后端停点和最终效果分别确认。
