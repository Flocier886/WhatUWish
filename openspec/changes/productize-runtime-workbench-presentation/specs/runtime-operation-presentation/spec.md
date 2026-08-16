## ADDED Requirements

### Requirement: 前端必须从原始事实派生 RuntimeOperation
系统 SHALL 在 Runtime Event reducer 之上通过纯展示投影按 `toolInvocationId` 形成 RuntimeOperation。Reducer MUST 继续保存经过校验的原始事件与公开 ArtifactReference，Operation 不得成为可写入、可持久化或可独立请求的第二权威模型。

#### Scenario: 收到完整普通工具生命周期
- **WHEN** reducer 已保存同一 invocation 的 `TOOL_STARTED` 与 `TOOL_RESULT`
- **THEN** Operation Projector 输出一个从 RUNNING 到真实终态的 Operation，而不是两个同级工具卡

#### Scenario: 回放旧历史数据缺少开始事件
- **WHEN** 已验证事件只有 Tool Result 或 Rich Progress 而没有 Tool Started
- **THEN** Projector 生成一个标记起点缺失的兼容 Operation，不猜测 startedAt 或创建伪造事件

### Requirement: 同一工具的过程、终态和 Artifact 必须聚合
系统 MUST 将 `TOOL_PROGRESS`、`TOOL_RESULT` 和 `ARTIFACT_CREATED.sourceToolInvocationId` 关联到同一 RuntimeOperation。一个 Artifact 的正式交付卡不得因 Rich artifact progress、final fileList 与 Replay 恢复而重复出现。

#### Scenario: DeepSearch 产生多条阶段事件
- **WHEN** 同一 DeepSearch invocation 依次产生搜索、选源、抓取、证据、完成和 Artifact 事件
- **THEN** 主过程区显示一个可更新的 Rich Operation 与一个正式文件交付入口，不逐条生成相同样式的工具卡

#### Scenario: Artifact 在终态后到达
- **WHEN** `ARTIFACT_CREATED` 晚于对应 `TOOL_RESULT` 到达
- **THEN** Projector 将 Artifact ID 增量关联到既有 Operation，且不会改变工具真实终态

### Requirement: Rich 阶段只能按版本化 Presentation 适配
系统 SHALL 仅按 `presentation.kind + presentationSchemaVersion` 选择 Rich 阶段适配器。适配器 MAY 为稳定内容形态声明 replace 或 append 合并策略，但 MUST NOT 根据工具名、MIME、扩展名或原始动态 JSON 猜测展示方式。

#### Scenario: 收到已注册阶段版本
- **WHEN** Progress 的 kind 与 schemaVersion 精确匹配已注册适配器
- **THEN** Operation 按适配器声明的 slot 与合并策略更新摘要和详情

#### Scenario: 收到未知阶段版本
- **WHEN** Progress 的 kind 或 schemaVersion 未注册
- **THEN** Operation 保留该阶段存在性并显示受控不可展示状态，不输出原始 JSON

### Requirement: Live 与 Replay 必须使用相同 Operation 投影
系统 SHALL 对 Live SSE 事件和 History Replay 事件调用同一 Operation Projector 与 presentation adapter，不得维护两套合并、去重或终态规则。

#### Scenario: 刷新正在展示的历史 Run
- **WHEN** 用户先观看 Live Run，随后从 History Replay 打开同一 Run
- **THEN** 相同 invocation 的状态、阶段组织和 Artifact 关系保持等价，仅允许发生由真实缺失事实导致的受控差异

### Requirement: 主对话区必须以可扫描方式展示运行过程
主对话区 SHALL 使用紧凑普通工具操作行、聚合 Rich Tool 过程卡和正式 Artifact 交付卡表达运行过程。多个 Progress MUST 原位更新或受控叠加，分析与技术细节 MUST 可折叠，动态文本不得改变固定工具控件的尺寸或造成布局跳动。

#### Scenario: 连续调用多个普通工具
- **WHEN** Agent 串行执行多个短工具
- **THEN** 用户能快速扫描每个工具的运行中或终态状态，而不会看到重复参数、Observation 和结果占据多张大型卡片

#### Scenario: Rich Tool 长时间运行
- **WHEN** Rich Tool 持续更新多个阶段
- **THEN** 同一过程卡显示当前状态和受控阶段摘要，用户可选择阶段进入详情工作区

### Requirement: 同一 Run 的工具调用必须收敛为过程组
系统 SHALL 将同一 Run 的普通工具与 Rich Operation 组织为一个可折叠执行过程组，而不是重复的大卡片序列。运行中默认展开并突出当前动作；Run 进入终态后默认收缩为状态、工具数量、成功/失败计数和最后摘要。用户手动折叠偏好只属于本地 UI，不得写入运行事实。

#### Scenario: Agent 连续调用多个工具
- **WHEN** 同一 Run 产生多个普通工具和一个 Rich Tool
- **THEN** 主对话只出现一个执行过程组，组内使用紧凑时间线表达调用顺序和真实状态，多次调用不会形成相同尺寸的大卡堆叠

#### Scenario: Run 从运行中进入终态
- **WHEN** 用户没有手动修改过程组展开状态且 Run 完成
- **THEN** 过程组自然收缩并保留结果摘要；用户仍可重新展开查看完整时间线

### Requirement: Rich Operation 的阶段折叠与详情导航必须分离
系统 SHALL 为 Rich Operation 提供独立阶段展开按钮。点击 Rich 内容区域 MUST 打开 Operation 详情，点击阶段内容 MUST 打开 Stage 详情，点击折叠按钮 MUST 只改变阶段可见性。

#### Scenario: 完成的 DeepSearch 包含多个阶段
- **WHEN** 用户在过程组中查看已完成 DeepSearch
- **THEN** 默认只显示研究摘要和阶段数量，用户可单独展开阶段，而不会因折叠动作意外切换详情

### Requirement: Rich 来源必须以安全可访问链接展示
已注册 Rich adapter MAY 为稳定 presentation 中的搜索、选源、抓取和证据来源输出受控链接。系统 MUST 再次校验 URL scheme，仅允许 `http` 与 `https`，并在新窗口安全打开；未知版本、任意文本和原始 JSON 不得被猜测为链接。

#### Scenario: DeepSearch 搜索结果包含公开来源 URL
- **WHEN** `deep_search.search_results.v1@1` 提供通过后端校验的来源身份
- **THEN** Stage 详情以可扫读来源项展示标题、域名和可点击地址，用户可以直接查看原始来源

### Requirement: 运行中状态必须自然表达当前进度
系统 SHALL 通过原位更新、当前节点强调、完成节点降权和稳定数量摘要表达 Agent 正在做什么。新增 Operation 或 Stage 不得造成控件尺寸跳动；动画 MUST 遵守 reduced-motion，且用户上翻会话后不得被新输出强制拉回底部。

#### Scenario: Rich Tool 连续发布阶段
- **WHEN** 当前 Rich Operation 从搜索更新到抓取和证据核验
- **THEN** 同一节点原位更新当前摘要、已完成阶段数和视觉状态，而不是追加多张相同过程卡

### Requirement: DeepSearch 详情必须表达完整且可理解的业务层级
已注册 DeepSearch presentation SHALL 在动态工作区中按查询与计划、搜索候选、选源理由、抓取结果、证据、研究结果与限制组织信息。成功、失败、证据不足和终止原因 MUST 使用受控用户文案区分；来源地址 MUST 保持可点击且不得由未知字段或原始 JSON 推断。

#### Scenario: 研究完成但存在来源限制
- **WHEN** DeepSearch 终态 presentation 同时包含研究结果、stop reason 和 limitations
- **THEN** Operation 概览清晰区分结论、完成原因与限制，用户无需查看原始事件或刷新页面
