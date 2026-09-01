## Why

当前 `deep_search_tool` 已具备独立 Rich API、研究状态机和基础提示词工程，但真实运行暴露出工作流质量缺口：显式查询与来源策略会自相矛盾，多个查询仍按串行执行，单一 Tavily 搜索和极小默认预算不足以支撑后续报告交付，且零证据时会直接停止而没有受控恢复路径。

本次变更要把 DeepSearch 从“具备研究步骤的工具”提升为“可稳定产出足量、可验证研究材料的独立研究 Agent”。提示词工程是该能力的核心组成，不是 JSON 输出格式的附属约束。

## What Changes

- 修复显式查询、问题策略和来源意图之间的矛盾，使调用方给出的查询不会在选源前被内部规则错误拒绝。
- 将计划查询改为受预算约束的并发检索；聚合、规范化和去重多个搜索 Provider 的候选来源，并保持单 Provider 的现有配置可用。
- 新增可选的 Reader/内容提取策略：先完成现有公开 URL 安全校验，再可使用 Jina Reader 获取可读正文；Reader 不可用、超时或内容质量不足时回退到现有安全直连抓取。
- 按 `quick`、`standard`、`deep` 提升默认搜索、候选和抓取预算，并同步调整服务端硬上限和 LLM 调用预算；调用方仍只能收紧而不能放宽服务端策略。
- 为零候选、零选源、抓取失败和零证据建立受控恢复与下一轮补查路径，避免把“没有任何证据”错误收束为不可解释的 `coverage_unavailable`。
- 将粗粒度阶段事件拆分为真实业务事实，例如搜索开始/完成、选源完成、抓取开始/完成、证据校验完成与覆盖复查完成；事件保持 Python 独立协议且不携带网页全文、完整 prompt 或密钥。
- 重写 Planner、来源选择、证据归因、覆盖复查、零证据恢复与研究证据包写作的提示词工程。每个节点拥有可单独审查的详细方法、输入语义、质量门槛、反例、失败策略和输出自检。
- 为并发、Provider 聚合、Reader 回退、零证据恢复、阶段事件、提示词合同和安全边界补充离线测试与中文维护注释。

## Capabilities

### New Capabilities

- `research-provider-aggregation`: 在不绑定 Java Runtime 的前提下，聚合多个可配置搜索 Provider 与可选内容提取 Provider，并以稳定、安全、可去重的候选和抓取结果供 DeepSearch 消费。

### Modified Capabilities

- `deep-search-rich-research-agent`: 调整独立 DeepSearch 工作流的默认饱和度、并发检索、零证据恢复和阶段事件语义。
- `research-evidence-gathering`: 调整研究计划、来源选择、证据归因与覆盖复查的提示词和验证要求，使它们覆盖多 Provider 候选、显式查询与受控恢复情形。

## Impact

- **Python**：主要影响 `app/deepsearch`、`app/research`、`app/tools/search_provider.py`、`app/tools/web_fetch.py`、正式 YAML 配置和对应测试。
- **外部契约**：保留 `/api/v1/rich-tools/deep-search/stream` 与最终 `deep_search_result.v1` 的独立边界；阶段事件会增加更精确的 phase，消费者应按追加事实而非覆写状态处理。
- **Java / Ledger / 前端**：本变更不新增 Java 特例、不修改普通工具适配器、不落 `ToolProgressLedger`、不实现 Replay projector 或前端 Renderer。它只为后续阶段提供更准确且稳定的 Python 事件事实。
- **依赖与配置**：不强制安装 LangChain/LangGraph。Jina Reader 采用 HTTP Provider 适配且默认关闭；未配置其他搜索 Provider 时继续使用 Tavily。
