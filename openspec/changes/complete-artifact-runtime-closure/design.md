## Context

此前的 `complete-artifact-runtime-ledger` 已完成工具显式声明产物的标准化采集和 artifact ledger 落账：Python/skill 工具返回 `artifacts` 或 `generatedArtifacts`，Java `ArtifactRuntimeCollector` 提取描述符，`DefaultToolRunner` 在 tool invocation 写入后调用 recorder。该链路保证了账本语义，但它不是完整运行时：没有 per-run 的产物事实源，没有稳定文件存储生命周期，工具结果中的文件信息也不会自动进入下一轮 ReAct observation，最终回复和历史回放同样不能恢复应交付的文件。

参考 `ai-agent-master`，文件本体由工具文件服务保存；Java 的 `AgentContext`、registry 和 ledger 只维护文件引用元数据。master 的 registry 绑定 tool call 与文件，formatter 负责向模型提供 artifactKey 摘要，最终 summary agent 根据选择协议确定交付文件。本项目保留既有 Java/Python 分层和正式 Python 工具运行时，不机械引入 master 的 `productFiles/taskProductFiles` 兼容列表。

约束如下：ledger 记录完整发生事实且不截断事实字段；artifact ledger 仅接纳可寻址、可复用的真实对象；LLM context 仅获得为决策准备的受控摘要；Python 工具不得访问 ledger 数据库；现有 tool observation 质量不能退化。

## Goals / Non-Goals

**Goals:**

- 将真实 artifact 文件从临时工作区提升为具备稳定 `storageKey`、按 run 隔离和生命周期策略的存储对象。
- 在 `AgentContext` 中维护每次 run 独立的 artifact registry，作为工具产物来源、可见性和 tool-call 归属的唯一运行期事实源。
- 在 tool ledger 写入前把当前 tool call 的可见 artifact 摘要加入最终 `llmObservation`，保证保存的 observation 与模型实际看到的内容一致。
- 用 registry 的绑定结果写 artifact ledger，并保持与 `toolInvocationId` 的强关联、幂等性和 fail-open 账本策略。
- 提供 artifactKey、最终产物选择、按需读回和历史 replay，使产物可以被后续工具、LLM 和前端结果层可靠消费。

**Non-Goals:**

- 不在本次引入云对象存储、独立文件管理微服务、前端下载/预览页面或用户上传 API；这些通过存储端口与 URL 元数据预留扩展点。
- 不将文件正文、完整脚本 stdout 或通用 structured output 写入 artifact ledger、AgentContext 或 LLM prompt。
- 不把普通 LLM 响应、tool summary、`artifact_read` 读取动作或 legacy pseudo artifact 重新写入 artifact ledger。
- 不复制 master 的 `productFiles/taskProductFiles`；如当前调用方需要文件列表，统一从 registry 的查询视图获取。

## Decisions

### 1. 文件本体由 Python artifact storage 保存，Java 只消费稳定元数据

新增 Python 侧 artifact storage 能力，工具在成功写出文件后立即将文件移动或复制到受控根目录下的 `sessionId/runId` 分区，并生成稳定 `storageKey`。工具响应必须携带 `artifactId`、`fileName`、`storageKey`、`storageRef`、大小、MIME、哈希、摘要、可见性和来源信息。`storageRef` 仅作当前可访问位置或兼容字段，后续读取以 `storageKey` 为主。

Java 侧定义存储访问端口，负责从 `storageKey` 构造读取、下载和预览能力的请求，不保留文件字节数组。初期实现可适配现有 Python 本地服务/工作目录；后续替换为对象存储无需改 registry、ledger 或 LLM 协议。

备选方案是让 Java 在 collector 阶段移动临时文件。该方案让 Java 依赖 Python 临时路径、跨进程权限和清理时序，且无法覆盖将来直接在 Python 侧生成的文件服务，因此不采用。

### 2. `ArtifactRuntimeRegistry` 是一次 run 内的唯一事实源

新增 `ArtifactRuntimeSource`（run/session/request/trace/step/toolCall/toolName）和 `ArtifactRuntimeBinding`（source + descriptor + storage metadata）。每个 `AgentContext` 创建并持有独立 registry；tool runner 在调用工具前建立当前 source，在拿到工具结果后将 collector 的有效描述符登记到该 source。

registry 负责按“同一来源 + artifactId，或同一来源 + storageKey，或同一来源 + storageRef + fileName”去重，按 `toolCallId` 查询，按 `visibility` 查询，并提供最终交付候选集。相同文件被 `rawPayload.artifacts` 与 `structured.generatedArtifacts` 重复声明时只登记一次；不同 tool call 即使使用同名文件也保留各自事实归属。

备选方案是继续让 `ArtifactRuntimeCollector` 同时承担 registry。collector 只适合纯解析、无状态的协议兼容；把运行期事实、可见性与选择状态放入 collector 会使职责混乱，因此不采用。

### 3. 运行期登记发生在 ledger 之前，ledger 从 registry 读取

工具执行完成后的固定时序为：collector 标准化声明 -> storage metadata 校验 -> registry 登记 -> formatter 更新 `ToolExecutionResult.llmObservation` -> 写 tool invocation ledger -> 根据当前 toolCallId 从 registry 取 binding 并写 artifact ledger。即使工具最终状态为失败，只要文件已经被保存并通过校验，仍须登记和落账该已发生的产物事实；不可解析的声明不得推断成 artifact。

`ArtifactRuntimeLedgerRecorder` 不再自行从任意 payload 猜测产物，而是接收 registry binding 和已持久化的 `toolInvocationId`。artifact 写入继续经由现有准入规则、幂等键和 fail-open 策略；ledger 保存完整元数据和引用，但不保存文件正文。

备选方案是继续在 tool ledger 后从 `ToolExecutionResult` 二次采集。它会使 registry、observation 与 ledger 使用的产物集合可能不同，无法证明模型看到和历史记录一致，因此不采用。

### 4. LLM 通过受控 artifact 摘要和稳定 artifactKey 使用文件

新增 formatter，由 registry binding 生成当前工具 observation 附加段，仅包含可见 artifact 的名称、类型、大小、摘要、读取方式和 `artifactKey`。默认 artifactKey 使用 `toolCallId::artifactId`；`artifactId` 由存储层生成或由稳定 `storageKey` 派生。它保留 master 的 `toolCallId::...` 归属语义，但避免同一工具调用产生同名文件时的歧义。

formatter 只补充当前 tool call 的产物，避免每轮重复注入所有历史文件。最终答复构建阶段从 registry 读取所有可交付且可见的 binding，向最终 LLM 提供候选摘要和选择指令。选择协议沿用 master 的 `$$$` 分隔段，分隔段只接受已注册 artifactKey；不合法、重复或不可见 key 均被忽略。没有显式选择时，仅在存在可见且 `artifactRole=output` 的产物时按 registry 顺序回退，内部 artifact 不得回退交付。

备选方案是把 artifact 列表塞入普通 `structuredOutput` 并让 ReAct 自行猜测。模型不保证消费该字段，且无法支持最终交付选择，因此不采用。

### 5. 读回和回放使用同一引用契约

`artifact_read` 及 Java 侧读回入口接收 artifactKey 或 storageKey，先由 registry（当前 run）或 artifact ledger（历史 run）解析为 storage metadata，再委托 storage gateway 按需读取并返回有长度/类型保护的预览 observation。读取动作是 tool invocation 事实，不会新建 artifact。

replay resolver 从最终文本的选择协议和 artifact ledger 的真实可见 binding 恢复 `summaryText`、`fileList`、`artifactRefs`。对于旧运行或未选择的结果，只能以明确的可见 output artifact 作受控回退，不能从 tool summary、LLM 文本或 legacy pseudo artifact 猜测文件。

## Risks / Trade-offs

- [当前 Python 工具的临时路径和部署路径不一致] → 存储层生成相对 `storageKey`，禁止把绝对临时路径作为唯一持久引用，并在测试中使用独立存储根目录。
- [同一文件在多个响应字段重复声明] → registry 在 source 范围内按稳定身份去重，ledger recorder 仅消费 binding。
- [artifact 摘要过长污染 ReAct context] → formatter 限制每个 tool call 的条目数与摘要长度，但不截断 ledger 事实字段或文件元数据原文。
- [LLM 输出错误 artifactKey] → parser 仅接受 registry/ledger 已知且可见的 key，忽略无效输入并记录诊断事实。
- [存储成功但 ledger 写入失败] → 文件和 registry 保持可读，ledger recorder fail-open 记录错误；通过幂等重试或 run 收尾补偿写入恢复账本。
- [运行结束过早清理文件导致 replay 失效] → 生命周期策略必须把“临时文件清理”和“已登记 artifact 保留”区分；清理仅作用于无绑定临时文件或超过保留期的可恢复对象。

## Migration Plan

1. 新增 storage 端口、Python 本地实现和运行期 registry，但保留当前 collector/recorder 的兼容入口。
2. 让 `artifact_save`、`file_write`、`skill_script_runner` 先迁移到稳定存储协议；对旧 `storageRef` 响应保留读取兼容。
3. 调整 `DefaultToolRunner` 的登记、observation 和落账时序，并以 feature-level 测试验证 tool ledger 与模型可见 observation 一致。
4. 接入最终选择、read-back 与 replay；确认历史查询只读取真实 artifact 后，再删除旧的 payload 二次猜测和重复对象。
5. 部署时配置 artifact storage 根目录与保留期；回滚时可关闭 registry 的上下文/选择消费，但已产生的 ledger 行和 storageKey 保持兼容可读。

## Open Questions

- 现有最终回复生成入口需要在实现审计中定位；若不存在独立 SummaryAgent，则在 ReAct 最终响应组装处注入候选上下文和选择解析，不新增空壳 agent。
- 初期本地 storage 的保留期、空间配额及后台清理触发器需要按部署环境确定；本次实现应提供配置和可测试策略，默认不得在 run 结束时立即删除已登记 artifact。
- 对用户上传、前端预览和下载鉴权，本次只固定 metadata/port 边界；实际 HTTP API 与权限模型留待对应功能变更处理。
