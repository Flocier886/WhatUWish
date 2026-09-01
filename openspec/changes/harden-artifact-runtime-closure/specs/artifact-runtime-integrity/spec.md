## ADDED Requirements

### Requirement: 真实 Artifact 的显式准入
系统 SHALL 仅将工具响应中显式声明、可寻址且通过元数据校验的 Artifact 登记到运行时 registry 和 `artifact_ledger`。允许的声明来源仅为 `artifacts`、`generatedArtifacts` 与 map 型 `artifactRefs`；系统 MUST NOT 从普通 observation、普通工具结果、LLM 文本、搜索候选或 `artifact_read` 的读取结果推断 Artifact。

#### Scenario: 工具显式声明真实产物
- **WHEN** 工具返回包含稳定 Artifact 身份、存储引用和必要元数据的显式 Artifact descriptor
- **THEN** 系统 SHALL 将该产物与当前 run、tool invocation 和 tool call 绑定，并持久化一条真实 Artifact 事实

#### Scenario: 普通工具文本不形成产物
- **WHEN** 工具仅返回 observation、文本结果或结构化业务结果，且没有允许的显式 Artifact 声明
- **THEN** 系统 MUST NOT 创建 Artifact registry binding 或 `artifact_ledger` 记录

#### Scenario: Artifact 读取动作不生成新产物
- **WHEN** `artifact_read` 成功读取一个既有 Artifact 的文本片段
- **THEN** 系统 MUST 将其作为工具调用事实记录，且 MUST NOT 为本次读取创建新的 Artifact 记录

### Requirement: 产物元数据由生成工具拥有
系统 SHALL 使用生成工具声明的 Artifact 元数据描述真实产物，包括可读摘要、角色、可见性、来源、名称、MIME、大小和稳定存储引用。Java 运行时 MAY 校验和标准化该元数据，但 MUST NOT 读取 Artifact 正文以猜测或生成 `contentSummary`。

#### Scenario: 生成工具提供可读摘要
- **WHEN** 工具声明一个可见的真实 Artifact
- **THEN** registry、Ledger、Runtime Event 和 Replay SHALL 使用该工具提供并经受控校验的摘要与元数据

#### Scenario: 声明缺少稳定位置
- **WHEN** 工具声明的候选对象没有有效的稳定存储引用或不满足真实 Artifact 准入规则
- **THEN** 系统 MUST 拒绝将该候选对象登记为真实 Artifact，且 MUST NOT 从正文或其他结果字段补猜位置

### Requirement: 最终交付 Artifact 选择一致
系统 SHALL 将运行过程中的 `ARTIFACT_CREATED` 与 Run 最终交付 Artifact 选择视为不同事实。最终交付候选 MUST 仅包含 `visibility=visible` 且 `artifactRole=output` 的 Artifact；显式选择有效候选时 SHALL 优先采用显式集合，无有效显式选择时 SHALL 对同一候选集合执行受控回退。实时完成结果和 History Replay MUST 产生一致的选择结果。

#### Scenario: Summary 显式选择输出产物
- **WHEN** 最终 Summary 引用一个或多个当前 run 中可见的 output Artifact key
- **THEN** 系统 SHALL 仅将这些有效引用解析为最终 `fileList`、`artifactRefs` 和 Artifact 标识

#### Scenario: Summary 没有有效选择
- **WHEN** 最终 Summary 未提供有效 Artifact key，且当前 run 存在可见 output Artifact
- **THEN** 系统 SHALL 使用相同可见 output 候选集合进行回退选择，并标注为回退选择

#### Scenario: 过程 Artifact 不自动成为最终交付物
- **WHEN** 运行中产生 visibility 为 internal 或 role 不为 output 的 Artifact
- **THEN** 系统 MAY 记录 `ARTIFACT_CREATED` 过程事实，但 MUST NOT 将该 Artifact 放入最终交付集合

### Requirement: 已删除 Artifact 不可用
系统 SHALL 将 `deleted=true` 的 Artifact 视为不可读、不可交付和不可作为选择回退候选的历史事实。系统 MUST 保留其来源事实，但 MUST NOT 将其表现为仍可用的 Artifact。

#### Scenario: 已删除产物不参与最终选择
- **WHEN** 一个 Artifact 在 Ledger 中被标记为 deleted
- **THEN** 最终选择和 History Replay MUST 排除该 Artifact，且不得将其作为可交付文件回退

#### Scenario: 已删除产物不能被解析为可读引用
- **WHEN** 当前或历史读取请求引用一个已删除 Artifact
- **THEN** 引用解析 SHALL 返回受控不可用结果，而不是暴露存储位置或尝试读取文件内容

### Requirement: Agent 读取与用户内容访问分离
系统 SHALL 仅将 `artifact_read` 用作 Agent 的受限 UTF-8 文本读取工具。其正文片段 MUST 只进入当前工具调用的受控 observation，structured result MUST 只包含定位和分页元数据。Java Runtime MUST NOT 通过 `artifact_read`、其 observation 或其 structured result 实现用户文件预览或下载。

#### Scenario: Agent 分段读取 Artifact
- **WHEN** Agent 使用 `artifact_read` 指定合法的 artifact 标识、offset 和 limit
- **THEN** 工具 SHALL 返回受限正文 observation 以及 `hasMore` 和 `nextOffset` 等定位元数据，且不创建新 Artifact

#### Scenario: Java 不复用 Agent observation 读取正文
- **WHEN** Java Runtime 需要解析当前或历史 Artifact 引用
- **THEN** 它 SHALL 只返回经 Ledger 校验的引用元数据或不可用状态，且 MUST NOT 解析 `artifact_read` observation 或读取不存在的 `structured.content`

### Requirement: Runtime 与 Replay 不泄露 Artifact 正文和私有存储引用
系统 SHALL 在 Runtime Event、History Replay、通用 Tool Invocation payload 和前端展示投影中仅暴露受控 Artifact 元数据。系统 MUST NOT 在这些通道中暴露完整 Artifact 正文、`storageKey`、`storageRef`、本地路径或未来文件服务内部凭据。

#### Scenario: 真实产物进入运行事件
- **WHEN** 一个真实 Artifact 被成功登记并投影为 `ARTIFACT_CREATED`
- **THEN** 事件 SHALL 包含 Artifact 身份、名称、类型、大小、摘要、可见性和来源调用关联，且 MUST NOT 包含正文或私有存储引用

#### Scenario: 历史 Run 回放产物
- **WHEN** 客户端请求一个含真实 Artifact 的历史 Run Replay
- **THEN** Replay SHALL 恢复受控引用和最终选择关系，且 MUST NOT 返回 Artifact 正文或私有存储引用
