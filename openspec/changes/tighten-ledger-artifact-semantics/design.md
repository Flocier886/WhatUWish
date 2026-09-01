# Ledger 表职责隔离与 Artifact 语义收紧设计

## 1. 当前状态分析

当前项目中 ledger 已经分出了 session、run、LLM invocation、Tool invocation、artifact 等表，但 artifact 的写入语义仍然带有早期 demo 阶段的宽泛设计。

当前核心问题是：

- `recordLlmCall(...)` 在记录 `llm_invocation_ledger` 后，还会追加一条 artifact 记录，用 `llm_response` / `inline_summary` 保存 LLM 响应摘要。
- `recordToolCall(...)` 在记录 `tool_invocation_ledger` 后，还会追加一条 artifact 记录，用 `tool_result` / `inline_summary` 保存 Tool observation 摘要。
- `ArtifactLedgerEntity` 的注释把 LLM 输出、Tool 结果、文件引用、计划结果都称为产物，导致边界过宽。

这会使 artifact 表无法只代表“可复用对象”。后续如果 memory、replay、artifact 浏览器或下载预览读取该表，就必须额外判断一条 artifact 到底是真产物还是调用摘要。

## 2. 目标职责边界

| 表 | 应承担职责 | 不应承担职责 |
| --- | --- | --- |
| `session_ledger` | 会话级聚合、run 计数、最新请求/摘要、会话状态、活跃时间 | LLM 调用细节、Tool 调用细节、artifact 内容 |
| `run_ledger` | 单次 run 生命周期、状态、开始结束时间、最终摘要、错误、trace/request/session 关联 | 每一次 LLM/Tool 调用明细、文件产物内容、memory 知识 |
| `llm_invocation_ledger` | LLM 调用事实、请求摘要、响应摘要、模型、token、耗时、错误、调用上下文摘要 | 可复用文件产物、Tool observation、run 统计 |
| `tool_invocation_ledger` | Tool 调用事实、输入摘要、输出摘要、`llmObservation`、`structuredOutput`、错误、耗时、artifact refs | 复制保存每个 Tool 结果为 artifact、保存 LLM 响应 |
| `artifact_ledger` | 可复用、可寻址、可回放或可展示的产物索引，例如文件、脚本输出、Python artifact、skill generated artifact、用户上传 | 普通 LLM 响应摘要、普通 Tool observation、run 最终摘要、memory 知识片段、无稳定引用的调试日志 |

## 3. Artifact 准入规则

一条记录只有满足以下语义，才应进入 `artifact_ledger`：

- 可复用：后续步骤、用户、回放或下载预览可以再次使用它。
- 可寻址：存在稳定的 `storageRef`、artifact ref、文件路径、对象 key、URL 或等价引用。
- 可追踪：能关联来源，例如 run、request、tool invocation、tool call、用户上传或文件写入动作。
- 可描述：至少能提供名称、类型、摘要、mime、大小、hash 或 metadata 中的一部分。
- 与 invocation 分离：它不是为了保存一次调用摘要而存在，而是调用过程中产生或引用的对象。

### 3.1 应进入 artifact_ledger 的对象

以下类型具备 artifact 资格：

- Python tool 产生的文件、图片、表格、报告、数据文件或其他可复用输出。
- skill runner 返回的 `generatedArtifacts`、`fileInfo` 或等价文件产物。
- 用户上传文件。
- Tool 或脚本明确写出的文件。
- 脚本 stdout/stderr 被保存成稳定文件或可复用结构化对象时的输出。
- 报告、PDF、图片、CSV、XLSX、JSON、代码文件、配置文件、日志文件等有稳定引用的对象。
- 后续工具可以通过 artifact ref 读取、下载、预览或作为输入继续处理的对象。

### 3.2 不应进入 artifact_ledger 的对象

以下内容不应作为新 artifact 写入：

- 普通 LLM response summary。
- 普通 Tool `preferredObservationText`。
- 普通 Tool 返回的“成功/失败/摘要”文本。
- `storageType=inline_summary` 的伪产物。
- `artifactType=llm_response`。
- `artifactType=tool_result`。
- run 最终 summary。
- memory snapshot、知识片段或经验总结。
- 无稳定 storage reference 的临时状态、调试消息、控制台提示。

## 4. Invocation Ledger 与 Artifact Ledger 的关系

### 4.1 LLM invocation

LLM 调用只负责记录模型调用事实。普通响应摘要应保留在 `llm_invocation_ledger`：

- request summary
- response summary
- model
- token usage
- latency
- status/error
- ext metadata

除非未来出现“LLM 直接生成一个可复用文件或对象，并已通过 artifact 流程登记”的情况，否则 LLM 调用路径不应自动创建 artifact 记录。

### 4.2 Tool invocation

Tool 调用负责记录工具调用事实和模型可见 observation：

- tool name
- input summary
- output summary
- `llmObservation`
- `structuredOutput`
- error
- latency
- `artifactRefs`
- ext metadata

如果 Tool 产生真实 artifact，`tool_invocation_ledger` 可以保存 artifact refs，用于从 invocation 跳转到 artifact。但 artifact 行必须来自明确的 artifact 注册或记录路径，不能由普通 Tool observation 自动派生。

### 4.3 Artifact ledger

Artifact ledger 是产物索引，不是调用摘要副本。它应回答的问题是：

- 这个 run 产生或引用了哪些可复用对象？
- 这些对象从哪里来？
- 它们在哪里存储？
- 能否下载、预览、回放或作为后续工具输入？
- 哪个 tool invocation 或用户动作产生了它？

它不负责回答“LLM 当时说了什么”或“Tool 当时返回了什么摘要”。这些问题由 invocation ledger 回答。

## 5. 参考 master 的设计取向

参考 `D:\JavaStudy\ai-agent-master` 时，应吸收职责模型，而不是机械复制字段。

master 中更清晰的方向是：

- `ToolArtifactRegistry` 在运行时登记 Tool 产生的文件绑定。
- Tool 执行结果仍然保留 `toolResult`、`llmObservation`、`structuredOutput`、`errorMsg` 等调用结果。
- `BaseAgent` 在记录 Tool invocation 后，只把 registry 中与当前 tool call 关联的 generated files 写入 artifact。
- `ArtifactRecordCommand` 和 `ArtifactRecord` 更偏向文件/对象索引，包含 source、role、visibility、fileName、storageKey、downloadUrl、previewUrl、mimeType、fileSize、metadata 等。

本项目后续实现不需要一次性复制 master 的全部字段，但应保留这个核心原则：Tool 的普通 observation 归 Tool ledger，Tool 产生的可复用文件或对象归 Artifact ledger。

## 6. 后续实现方向

后续 `/opsx:apply` 或代码开发阶段建议按以下顺序推进：

1. 收紧 `ArtifactLedgerEntity` 的注释和字段语义说明，移除“LLM 输出、Tool 结果都算产物”的宽泛表达。
2. 移除 `recordLlmCall(...)` 中自动写入 `llm_response` / `inline_summary` artifact 的逻辑。
3. 移除 `recordToolCall(...)` 中自动写入 `tool_result` / `inline_summary` artifact 的逻辑。
4. 保留 `llm_invocation_ledger`、`tool_invocation_ledger` 原有摘要、observation、structured output 和 ext 写入。
5. 保留 Tool invocation 对 `artifactRefs` 的记录能力。
6. 增加 artifact 准入保护，例如 `ArtifactEligibilityPolicy`、`ArtifactLedgerGuard` 或在 `recordArtifact(...)` 内集中校验。
7. 明确禁止新写入 `inline_summary`、`llm_response`、`tool_result` 这类伪 artifact。
8. 为 Python artifacts、skill runner generated artifacts、用户上传、文件写出、脚本输出预留显式 artifact 写入入口。
9. 更新 memory artifact 抽取逻辑，使其只把 artifact 表视为可复用产物索引。
10. 更新测试，保证普通 LLM/Tool 调用不会产生 artifact 行。

## 7. 历史数据兼容

本变更不要求立即迁移历史数据。对于已经存在的旧记录：

- `artifactType=llm_response` 视为 legacy pseudo artifact。
- `artifactType=tool_result` 视为 legacy pseudo artifact。
- `storageType=inline_summary` 视为 legacy pseudo artifact。

后续读取侧应优先过滤这些 legacy pseudo artifact，避免 memory、replay、artifact 浏览把它们当作真实产物。是否清理历史数据可作为单独维护任务处理。

## 8. 验收标准

本变更完成后，应满足：

- 普通 LLM 调用只新增 LLM invocation 记录，不新增 artifact 记录。
- 普通 Tool 调用只新增 Tool invocation 记录，不新增 artifact 记录。
- Tool invocation 中已有的 `artifactRefs` 能继续保留。
- 只有符合 artifact 准入规则的可复用对象才能新增 artifact 记录。
- `artifact_ledger` 的实体注释、服务方法和测试名称能体现“可复用产物索引”语义。
- 历史伪 artifact 有明确 legacy 兼容策略。

## 9. 与后续工作的关系

这次变更是 artifact 正式化的前置约束。完成后，后续可以继续推进：

- Python artifacts 的正式登记和存储引用。
- skill runner `generatedArtifacts` 的 artifact ledger 写入。
- 用户上传文件进入 artifact ledger。
- 文件写出和脚本输出 artifact 化。
- artifact replay、download、preview、read-back。
- memory 从 artifact 索引中提取可复用事实，而不是从调用摘要中猜测产物。
