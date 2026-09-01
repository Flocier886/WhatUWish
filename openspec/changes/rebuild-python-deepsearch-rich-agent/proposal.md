## 为什么要做

当前 `deep_search_tool` 的研究内核已经具备多轮检索、来源筛选、证据核验、覆盖审查、研究写作和 artifact 保存能力，但它仍然是通用 Python Tool Runtime 中的一项同步工具：入口、请求、结果、`llmObservation`、`ledgerFacts` 和 artifact 返回格式都受 `ToolExecuteRequest` / `ToolExecuteResponse` 约束。工具只有完整结束后才能返回，Python 不能自然表达研究过程中的阶段和新产生的产物。

这与 Rich Tool 的目标不符。DeepSearch 应是独立、受约束的研究 Agent：Python 拥有研究工作流和领域事件，Java 在后续阶段消费这些事实并负责 ReAct、Ledger、Replay 与前端投影，而不是由 Python 模拟 Java Runtime。

本变更是 Rich Tool 接入的第一阶段，只重铸 Python DeepSearch。它建立可独立运行和测试的研究 API、事件协议、artifact 描述、完整 prompt 与工作流边界，为后续 Java 专属接入创造稳定契约。

## 变更内容

- 将 DeepSearch 的正式研究入口重构为独立的 Python Rich Tool API：`POST /api/v1/rich-tools/deep-search/stream`，以 SSE 持续输出版本化领域事件和最终结果。
- 定义 Python 所拥有的 `DeepSearchStartRequest`、`DeepSearchEvent`、`DeepSearchResult`、`DeepSearchArtifactDescriptor` 与研究状态模型；它们不得引用 Java 的 `ToolInvokeRequest`、`ToolResultPayload`、`llmObservation`、Ledger Entity、Replay DTO 或前端 DTO。
- 将现有受控研究内核迁入独立 Rich Tool 编排层：研究计划、来源筛选、正文核验、覆盖审查、质量优先的缺口驱动多轮补充检索和研究证据包生成均由 Python 执行，并通过阶段专属 prompt 和结构化校验保证质量。`quick`、`standard`、`deep` 分别最多执行 1、2、3 轮研究；第二、三轮只能补足上一轮 Coverage 已识别的明确缺口，证据充分时提前收束，最终轮只记录限制。
- 将产物从“最终报告”调整为可供后续报告交付能力消费的 `research_evidence_package`。它是可复用的研究成果，不是面向最终用户的 HTML/PPT/正式报告交付。
- 让 Python 在 artifact 原子发布后立即发出 `artifact_created` 领域事件；本阶段只保证 Python 的物理存储和事件顺序，Java 的即时 ledger 登记、SSE 转发、历史 Replay 与前端预览由后续阶段实现。
- 引入不依赖 Java 运行时的 Python 取消令牌、事件发布器和 artifact 存储 scope，使 SSE 客户端断开时研究工作流能在下一项副作用前受控停止。
- 为协议、事件顺序、取消、部分失败、artifact 原子发布、prompt 安全边界和研究质量规则补充 Python 测试与中文注释。

## 不在本变更范围内

- 不实现 Java `DeepSearchTool`、SSE client、预创建 `ToolInvocationLedger(RUNNING)`、`ToolProgressLedger`、Replay projector、Runtime Event 或前端 renderer。
- 不修改 `DefaultToolRunner`、`PythonToolAdapter` 或 `DefaultToolReplayProjector` 来迁就 DeepSearch；它们继续只服务普通工具。
- 不实现最终报告交付工具、HTML/PPT/Office 文件生成、前端 artifact 预览/下载 API 或对象存储迁移。
- 不实现 Python 内部每次 LLM 调用的完整业务 Ledger，不持久化原始 prompt、模型原始响应、token 明细或推理内容。
- 不引入 LangChain、LangGraph、CrewAI 或无边界的自由 Agent 循环。Python 内部仍是受预算、状态和 schema 约束的有限研究工作流。

## 迁移边界

本变更不会复制两套 DeepSearch 核心。现有 `app/deepsearch` 研究模型、节点、证据服务和 storage 基础会被重构后复用；新的 Rich API 直接调用同一研究核心。

在 Java 第二阶段切换到 Rich API 前，旧 `app/tools/deep_search.py` 可作为临时兼容包装保留，使当前已配置的同步调用不立即失效；它不再承载新的研究逻辑、事件协议或测试。Java 切换必须与旧包装、旧工具注册和旧配置的删除在同一个后续变更中完成，不能长期维持两条正式入口。

## 影响

- **Python**：主要改动。新增 Rich API、事件流、独立领域模型、执行上下文/取消、artifact scope 和测试；重构现有 DeepSearch 服务、节点接口与文档。
- **Java**：本阶段不写运行代码，但后续接入必须以本变更定义的 Python API 和事件契约为唯一依据。
- **Ledger / Replay / 前端**：本阶段不改。事件协议会为后续“先持久化、再向前端发布”的完整阶段 Replay 链路预留必要字段。
- **配置**：研究 LLM 和搜索配置继续仅由 Python 进程环境提供；Java 不向 Python HTTP 请求传递密钥。
