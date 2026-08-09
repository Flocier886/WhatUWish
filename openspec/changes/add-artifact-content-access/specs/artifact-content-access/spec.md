## ADDED Requirements

### Requirement: Artifact 内容访问必须以账本事实和运行归属为准
系统 SHALL 仅允许通过 `runId + artifactId` 定位已登记的真实 Artifact，并在读取内容前校验该 Artifact 归属于目标 Run、未被软删除、对用户可见且为可交付 output。系统 MUST 不以文件名、工具名、普通 observation、工具结构化输出或客户端提供的存储引用推断 Artifact 身份。

#### Scenario: 访问当前 Run 的可交付 Artifact
- **WHEN** 客户端以某 Run 的 `runId` 和该 Run 中一个可见、未删除的 output Artifact 的 `artifactId` 请求交付元数据
- **THEN** 系统返回该 Artifact 的受控交付元数据和可用访问能力

#### Scenario: Artifact 不属于目标 Run
- **WHEN** 客户端使用某个 Run 的 `runId` 请求另一个 Run 中 Artifact 的 `artifactId`
- **THEN** 系统拒绝该请求并且不泄露该 Artifact 的存储位置、正文或所属其他 Run 的信息

### Requirement: 用户内容访问必须独立于 Agent 决策工具
系统 SHALL 通过后端拥有的 Artifact Content Access Service 处理用户的预览和下载。系统 MUST 不调用 `artifact_read`、不得复用 Agent observation，也不得将 Artifact 正文通过 Runtime Event、Replay DTO 或最终回答下发给前端。

#### Scenario: 用户预览 Markdown 交付物
- **WHEN** 客户端请求一个通过访问决策的 Markdown Artifact 预览
- **THEN** 系统经内容存储 Port 读取受限内容并返回预览响应，且该响应不包含 `storageKey`、`storageRef` 或本地路径

#### Scenario: Agent 读取 Artifact 用于下一步决策
- **WHEN** ReAct 在工具调用中使用 `artifact_read` 获取 Artifact 片段
- **THEN** 系统仅将符合既有预算的片段作为 Agent observation 使用，且不将该读取结果变成用户预览或下载响应

### Requirement: 访问状态和失败反馈必须受控
系统 SHALL 对不可见、软删除、物理缺失、不可读、作用域不匹配、预览格式不支持和预览超限等情况返回稳定的访问状态或业务错误。系统 MUST 不在错误响应、日志投影、Runtime Event 或前端 DTO 中暴露内部存储引用或物理路径。

#### Scenario: 软删除 Artifact 的历史回放和内容访问
- **WHEN** 已关联到历史 Run 的 Artifact 被标记为 `deleted=true`
- **THEN** 历史 Run 的运行事实仍可回放，但该 Artifact 的 metadata 表示不可访问且预览和下载均被拒绝

#### Scenario: 物理文件已缺失
- **WHEN** 账本记录仍存在但内容存储 Adapter 无法找到物理文件
- **THEN** 系统返回受控的不可用状态并保留 Artifact 身份与运行归属，不返回底层文件系统异常详情

### Requirement: 预览和下载必须具有不同的内容语义
系统 SHALL 仅对受支持且未超过预览预算的 Markdown Artifact 提供预览；预览 MUST 以纯文本 Markdown 内容返回，由前端安全渲染。系统 SHALL 对通过访问决策的文件提供流式下载，并以 attachment 语义设置安全的文件名和 MIME 响应头。

#### Scenario: 超出预览预算的 Markdown 文件
- **WHEN** 客户端请求超过配置预览字节预算的 Markdown Artifact
- **THEN** 系统声明预览不可用或返回稳定的预览超限状态，同时在该 Artifact 可下载时保留下载能力

#### Scenario: 下载通用交付文件
- **WHEN** 客户端下载一个通过访问决策且物理内容可用的 Artifact
- **THEN** 系统以流式响应发送文件并使用 attachment 下载语义，且不要求前端持有持久化下载 URL
