# 收紧 Ledger 表职责与 Artifact 语义

## 概述

当前项目已经具备 `session_ledger`、`run_ledger`、`llm_invocation_ledger`、`tool_invocation_ledger`、`artifact_ledger` 等账本能力，但早期搭建 ledger 框架时，`artifact_ledger` 的语义过宽，已经开始承担 LLM 响应摘要、Tool 普通结果摘要等本应属于 invocation ledger 的职责。

这会导致 artifact 表不再可信：后续 memory、replay、artifact 浏览、文件复用、下载预览等能力读取 artifact 时，无法直接判断一条记录到底是可复用产物，还是一次调用的普通文本摘要。

本次变更目标是先完成语义隔离和职责收紧，为后续正式开发 master-style artifact 流程打地基。代码层面的完整 artifact 注册、存储、回放和展示流程不在本阶段完成，等待后续指令再实现。

## 背景与问题

### 1. artifact_ledger 当前语义过宽

当前 `ArtifactLedgerEntity` 注释把 artifact 定义为可以记录 LLM 输出、Tool 结果、文件引用、计划结果等关键产物。这种定义在 demo 阶段方便，但正式化后会模糊三个核心概念：

- invocation ledger：一次 LLM 或 Tool 调用发生了什么。
- artifact ledger：运行过程中产生了哪些可复用对象。
- observation/context：模型当下能看见什么，用于下一步决策。

如果 artifact 同时存 LLM 普通文本、Tool 普通 observation、文件产物、脚本产物、用户上传内容，它就不再是 artifact 索引，而是另一个混合流水表。

### 2. LLM 普通响应不应进入 artifact_ledger

LLM 调用的请求摘要、响应摘要、模型、token、耗时、错误等信息应由 `llm_invocation_ledger` 承担。普通 LLM 回复即使对运行过程重要，也只是一次模型调用事实，不天然是可复用文件或对象。

因此，类似 `artifactType=llm_response`、`storageType=inline_summary` 的伪 artifact 写入应被移除或禁止新增。

### 3. Tool 普通结果不应进入 artifact_ledger

Tool 调用的输入、输出摘要、`llmObservation`、`structuredOutput`、错误和耗时等信息应由 `tool_invocation_ledger` 承担。

Tool 可以产生 artifact，也可以只返回 observation。只有当 Tool 明确产生可复用对象，例如文件、脚本输出文件、Python artifact、skill runner `generatedArtifacts`、用户上传引用等，才应写入 `artifact_ledger`。普通 `preferredObservationText` 不应被包装成 `tool_result` artifact。

### 4. 混合语义会污染后续 memory 和 replay

memory 和 replay 后续需要从 ledger 中提取稳定事实。如果 artifact 表混有调用摘要，memory 抽取很容易把一次普通调用记录误判成可复用产物，replay 也无法可靠展示“本次运行产生了哪些对象”。

因此必须先把 artifact 表语义收紧，再继续推进 artifact 流程、memory 抽取和 replay 投影。

## 目标

- 明确各 ledger 表的职责边界。
- 将 `artifact_ledger` 收紧为只记录可复用产物对象。
- 将普通 LLM 摘要保留在 `llm_invocation_ledger`。
- 将普通 Tool 摘要、`llmObservation`、`structuredOutput` 保留在 `tool_invocation_ledger`。
- 保留 Tool invocation 对 artifact refs 的引用能力，但不因此自动制造 artifact 行。
- 为后续 Python artifacts、skill runner `generatedArtifacts`、用户上传、文件写出、脚本输出等正式 artifact 写入链路预留清晰规则。
- 防止未来新增代码再次把 `inline_summary`、`llm_response`、`tool_result` 写进 artifact 表。

## 非目标

- 本次不实现完整 artifact registry、文件存储、下载预览或回放页面。
- 本次不重构 memory/replay 的完整投影流程。
- 本次不新增 step ledger。
- 本次不改变 skill runtime 的默认工具链。
- 本次不改变 Tool observation 的质量要求，也不弱化 `llmObservation` 与 `structuredOutput` 的分离。
- 本次不迁移或清洗历史数据库中的旧伪 artifact 数据，只定义新写入和读取侧的兼容策略。

## 变更范围

本次规格覆盖以下方向：

- 梳理 `session_ledger`、`run_ledger`、`llm_invocation_ledger`、`tool_invocation_ledger`、`artifact_ledger` 的目标职责。
- 定义 artifact 准入规则和禁止规则。
- 约定普通 LLM / Tool 调用记录只能写 invocation ledger，不能顺手复制到 artifact ledger。
- 约定 Tool invocation 可保存 artifact refs，用于连接真实 artifact。
- 约定历史 `inline_summary`、`llm_response`、`tool_result` 类伪 artifact 视为 legacy 数据，后续查询、memory 抽取和展示应谨慎过滤。
- 为后续实现准备测试清单和完成标准。

## 预期结果

完成后，新的 ledger 写入语义应满足：

- `artifact_ledger` 中的新记录默认可信，表示一个可复用、可寻址、可回放或可展示的产物。
- 普通 LLM 输出不会再作为 `llm_response` artifact 落库。
- 普通 Tool observation 不会再作为 `tool_result` artifact 落库。
- Tool 生成的真实 artifact 可以通过 artifact refs 与 `tool_invocation_ledger` 关联。
- memory/replay 后续可以把 artifact 表当作产物索引，而不是再次做复杂语义猜测。

## 为什么现在做

run 生命周期单一所有权修复之后，ledger 的下一层风险就是表职责混杂。artifact、memory、replay 都依赖 ledger 事实可信；如果 artifact 表继续混入调用摘要，后续每新增一个能力都要绕开这笔历史债。

这次先收紧语义，是一个小范围但收益很高的正式化动作：不急着把 artifact 全流程做大，而是先把“什么东西有资格叫 artifact”定清楚。
