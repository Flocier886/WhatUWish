## ADDED Requirements

### Requirement: 运行详情必须由独立弹性工作区承载
系统 SHALL 在桌面端提供与主对话区并列的右侧详情工作区，用于展示选中的 RuntimeOperation、Rich Tool 阶段或 Artifact。主对话区负责摘要，详情工作区负责完整的受控信息，两者不得各自维护一套不一致的运行数据。

#### Scenario: 用户选择普通工具操作行
- **WHEN** 用户点击主对话区中的普通工具 Operation
- **THEN** 右侧工作区显示工具身份、生命周期、受控参数摘要、Observation、错误和关联 Artifact，而主对话区保持紧凑

#### Scenario: 用户选择 Rich Tool 阶段
- **WHEN** 用户点击已注册的 Rich Progress 阶段
- **THEN** 右侧工作区按 presentation adapter 展示该阶段详情，不解析原始 Tool Result JSON

### Requirement: 工作区选择必须支持自动跟随与用户固定
系统 SHALL 在没有手动选择时默认跟随当前 Run 最新的活跃 Operation。用户手动选择历史 Operation、阶段或 Artifact 后，选择 MUST 进入固定状态，新事件不得抢占；切换 Run、目标失效或用户明确恢复跟随后，系统按确定性规则选择新目标。

#### Scenario: 新工具开始且用户未手动选择
- **WHEN** 当前 Run 收到新的 `TOOL_STARTED` 且工作区处于自动跟随状态
- **THEN** 工作区切换到新 Operation 并展示运行中状态

#### Scenario: 用户正在查看历史阶段
- **WHEN** 用户已经固定选择一个较早阶段且当前 Run 又收到新 Progress
- **THEN** 工作区继续显示用户选择的阶段，并在不抢占焦点的位置提示存在新活动

### Requirement: 桌面工作区必须支持调整、折叠和专注
桌面布局 MUST 为主对话与详情工作区定义稳定的最小宽度、最大宽度和拖拽边界，并提供折叠详情与详情专注模式。调整布局不得改变运行事实、当前 Run 或选择目标，文字和按钮不得因拖拽发生不连贯重叠。

#### Scenario: 用户拖拽详情分隔条
- **WHEN** 用户在允许范围内调整右侧工作区宽度
- **THEN** 主对话与详情按受控 grid 重新布局，工具按钮保持固定尺寸，正文在自身容器换行或滚动

#### Scenario: 用户进入详情专注模式
- **WHEN** 用户选择专注查看长阶段详情或 Artifact
- **THEN** 详情区域获得主要可用空间，并提供明确的返回或恢复布局操作

### Requirement: 移动端必须使用可操作的详情 Sheet
在移动和窄屏视口中，系统 SHALL 使用近全屏 Sheet 承载运行详情，不得把导航、对话和详情压缩为多栏。Sheet MUST 保持关闭、返回、预览和下载操作可触达，并在关闭后恢复原触发元素焦点与会话滚动位置。

#### Scenario: 320px 视口打开工具详情
- **WHEN** 用户在 320px 宽度视口选择一个 Operation
- **THEN** 详情 Sheet 完全位于视口内，标题、状态、正文和操作不重叠，页面不产生横向溢出

### Requirement: 详情工作区必须遵守展示安全边界
详情工作区 MUST 只消费 Runtime Event / Replay DTO、RuntimeOperation 派生数据和 Artifact Content Gateway。它不得访问数据库、对象存储、`storageKey`、`storageRef`、endpoint、bucket、持久 URL、未受控原始 JSON 或默认加载的 Artifact 正文。

#### Scenario: 查看 Artifact 详情
- **WHEN** 用户选择一个 Artifact 目标但尚未执行预览动作
- **THEN** 工作区只显示公开文件身份与访问状态，正文仅在用户触发后通过既有 File Service 获取

### Requirement: 旧工作区职责必须收敛为单一真实入口
系统 SHALL 审计并收敛已有 Timeline、Event Detail、Workspace 与当前 Conversation 组件。最终产品页面 MUST 只有一套选择状态、一套 Operation 投影和一个详情入口，不得保留相互独立的 Demo Runtime Console 作为平行产品模型。

#### Scenario: Live 与 History 页面使用详情工作区
- **WHEN** 用户从实时对话或历史回放选择运行节点
- **THEN** 两者复用相同的工作区目标、详情组件和数据派生规则

### Requirement: 用户选择详情目标时工作区必须主动可见
系统 SHALL 将用户点击 Operation、Rich Stage 或 Artifact 解释为明确的“查看详情”动作。桌面工作区已折叠时 MUST 自动展开并保持目标可见；移动端 MUST 打开同一目标的详情 Sheet。后台自动跟随更新不得强制展开用户主动折叠的工作区。

#### Scenario: 点击工具时桌面工作区已折叠
- **WHEN** 用户点击主过程区中的工具或阶段内容
- **THEN** 系统选择目标并立即展开右侧工作区，展示清晰选中反馈，而不是只在不可见状态中更新 target

### Requirement: Rich Stage 详情必须能够返回父 Operation
系统 SHALL 在 Stage 详情中显示所属 Operation 的层级关系和明确返回操作。返回 MUST 由 Stage 已有的 `runId + operationId` 派生父目标，不得新增平行导航 store；桌面与移动端行为一致。

#### Scenario: 从研究概览进入阶段详情
- **WHEN** 用户查看某个 Rich Stage 后选择“返回研究概览”
- **THEN** 工作区回到同一 Operation 详情并保留工作区或 Sheet，不要求刷新页面

### Requirement: 桌面工作区必须提供动态与文件一级视图
系统 SHALL 在桌面右侧工作区提供明确的“动态”和“文件”一级视图。动态视图 MUST 承载 Operation、Rich Stage 与运行终态，文件视图 MUST 聚合当前 Session/Run 的公开 ArtifactReference、访问状态和既有预览/下载入口；切换视图不得复制运行事实、Artifact 正文或建立平行选择 store。

#### Scenario: 用户从动态切换到文件
- **WHEN** 当前 Run 已产生一个或多个 Artifact 且用户选择文件视图
- **THEN** 工作区显示去重后的文件列表和访问操作，正文仍只在用户触发预览后通过既有 Content Gateway 获取

#### Scenario: 用户点击主对话中的 Artifact
- **WHEN** 用户从主对话文件卡选择查看详情
- **THEN** 桌面工作区主动展开、切换到文件视图并选中对应 Artifact；移动端打开对应 Artifact Sheet

### Requirement: 自动跟随必须选择最新可展示阶段
系统 SHALL 在工作区处于 follow 模式时跟随当前 Run 的最新 Operation；当该 Operation 产生新的已注册 Rich Stage 时，动态视图 MUST 更新到最新可展示 Stage。用户固定历史目标后，新事件不得抢占；系统 MUST 提供明确操作恢复跟随最新。

#### Scenario: DeepSearch 从搜索进入抓取
- **WHEN** 工作区处于 follow 模式且同一 DeepSearch Operation 收到新的抓取 Stage
- **THEN** 动态视图在同一工作区中切换到抓取内容，并保留 Operation 与阶段导航上下文

#### Scenario: 用户恢复跟随最新
- **WHEN** 用户固定查看历史 Stage 后点击“跟随最新”
- **THEN** 系统立即选择当前 Run 最新可展示的 Operation 或 Stage，并继续接收后续自动更新

### Requirement: 桌面阶段导航必须保持平面连续
桌面动态视图 SHALL 同时提供所属 Operation 概览、阶段导航与当前阶段内容。切换 Stage MUST 在同一工作台内完成，不得要求刷新页面或进入只能通过返回按钮退出的独立详情页。移动端 MAY 保留返回父 Operation 的层级导航，但两者 MUST 共用同一 WorkspaceTarget。

#### Scenario: 桌面查看多个研究阶段
- **WHEN** 用户依次选择搜索、选源、抓取和证据 Stage
- **THEN** 阶段导航保持可见，内容区原位切换，工作区宽度、滚动根和一级视图保持稳定
