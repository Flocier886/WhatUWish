## 1. 契约与设计校验

- [x] 1.1 审计第一阶段 `SearchProvider`、`web_fetch`、`ToolExecuteResponse`、artifact storage、Artifact Runtime Registry、Runtime Event/Replay DTO 的实际调用点，确认可复用接口与字段约束。
- [x] 1.2 定义 Python `ResearchLlmSettings`、provider client、模型阶段请求/响应 schema、研究请求、有效预算、查询执行记录、候选来源、选择来源、抓取结果、证据条目、`researchTrace.v1` 和 `research_evidence_manifest.v1` 模型；固定版本号、稳定 `sourceId` / `internalCallId` 与研究级错误码。
- [x] 1.3 定义 `research_gather_tool` 的 Java dev/test 参数 schema、工具描述与研究运行可用工具集合；确保它不使通用 Agent 获得不受约束的网络预算。

## 2. Python 正式模型配置与受控内部 Agent

- [x] 2.1 新增 Python 正式研究模型配置层：环境变量解析、与 Java 同源部署配置的兼容回退、启动/首次使用校验、脱敏日志与测试替身注入；禁止从 Java 请求或配置文件读取密钥。
- [x] 2.2 实现 OpenAI-compatible `ResearchLlmClient`：统一超时、有限重试、错误分类、受控输出长度和脱敏诊断；为未来多 Provider 保留接口，不复制 Java LLM runtime 或 ledger。
- [x] 2.3 编写并版本化内部提示词和 JSON schema：`ResearchPlan.v1`、`SourceSelection.v1`、`EvidenceMapping.v1`、`SufficiencyReview.v1`；明确网页内容是不可信资料、模型无网络/文件/预算权限、不得生成最终报告。
- [x] 2.4 实现内部阶段执行器：schema 校验、一次修复重试、`internalCallId`、阶段计数/耗时/错误摘要，以及不包含 prompt/原始响应/token 的 `researchTrace.v1`。

## 3. Python 研究编排核心

- [x] 3.1 实现研究请求验证和预算解析：主题/问题/显式查询规范化、部署硬上限收紧、预算消耗计数及 `research_request_invalid` 语义。
- [x] 3.2 实现 `ResearchPlan.v1` 到 SearchProvider 编排：复用真实 Provider，记录每次查询的成功/失败、候选数和受控失败信息，不复制 Provider HTTP 逻辑。
- [x] 3.3 实现候选来源归一化、规范 URL 去重、查询关联和稳定 sourceId；实现 `SourceSelection.v1` 的 sourceId/预算/域名策略验证和最终 selection order。
- [x] 3.4 实现选中 URL 的 SafeFetcher 编排：复用既有 SSRF、重定向、MIME、超时和正文预算边界；处理部分成功，保留抓取失败事实。
- [x] 3.5 实现 `EvidenceMapping.v1` 的摘录定位验证、提示注入隔离、稳定 evidence entry、抓取状态和局限说明；禁止将简单匹配升格为结论。
- [x] 3.6 实现一次受限的 `SufficiencyReview.v1` 补充检索分支：只允许在剩余预算内执行一次，必须保留未覆盖问题与停止原因。
- [x] 3.7 实现 `research_evidence_manifest.v1` 的 Markdown/JSON 构建和主 manifest artifact 保存，复用 Python artifact storage 与标准 artifacts 描述符。
- [x] 3.8 实现 `research_gather_tool` 响应组装：分离 `llmObservation`、受控 `structured`、`researchTrace` / `ledgerFacts`、artifact 描述符和整体/部分失败语义。
- [x] 3.9 注册 Python Tool，并更新 Python Runtime README/运行说明，明确模型配置、预算、Provider 前提、安全边界、manifest 不含网页全文及完整 Python LLM Ledger 的后续边界。

## 4. Java Runtime、Ledger 与展示投影

- [x] 4.1 在 Java 开发/测试配置中注册 `research_gather_tool`，并实现配置与 Python Registry/schema 一致性测试；确认 Java 不会将模型密钥传给 Python。
- [x] 4.2 审计并扩展 Java Python Tool Adapter/Tool Result 映射，确保研究 tool 的 `llmObservation`、`structuredOutput`、`researchTrace` ledgerFacts 和真实 manifest artifact 均沿用标准链路。
- [x] 4.3 扩展 Runtime Event 与 Replay 展示 DTO：由 research 专属 projector 从稳定 structured output 映射强类型研究摘要与完成态阶段事实；普通工具在无专属投影时安全降级，不向默认 projector 注入研究语义。
- [x] 4.4 添加 Java 单元/集成测试，验证成功、部分成功、模型配置失败、无效模型 schema、预算失败、manifest 保存失败和安全抓取失败均形成可读 observation、正确 Tool ledger 与 artifact 关联。
- [x] 4.5 添加 SSE 与历史 Replay 契约测试，验证研究专属 projector 的两条路径具有一致的摘要/完成态 trace 语义，且不暴露正文、Provider 原始 payload、密钥、本地路径、内部 prompt 或原始模型响应。

## 5. Python 测试与质量回归

- [x] 5.1 为 ResearchLlmSettings、缺失/认证/限流/超时、脱敏日志、结构化 schema、有限修复重试和调用预算补充 mock LLM 测试。
- [x] 5.2 为预算校验、查询失败、候选去重、选择顺序、域名多样性和无候选结果补充离线单元测试。
- [x] 5.3 为抓取成功、单项失败、全部失败、截断摘录、部分成功、稳定 sourceId、摘录定位校验和提示注入隔离补充 mock Provider/mock Fetcher/mock LLM 测试。
- [x] 5.4 为有限充分性复查、补充检索、停止原因和 `researchTrace.v1` 受控字段补充工作流测试。
- [x] 5.5 为 manifest schema、artifact 元数据、artifact storage 失败、observation 预算和禁止全文/内部 prompt/原始模型响应泄漏补充测试。
- [x] 5.6 回归第一阶段 Search Provider、web_fetch security、artifact storage、普通 Python 工具和现有 ReAct observation 测试。

## 6. 真实验收与交付准备

- [ ] 6.1 在本地以同源部署方式注入真实 Tavily 与 Research LLM 配置后，以明确研究主题执行一次受限预算的 `research_gather_tool`；记录实际内部阶段、搜索/抓取数量、来源、限制和 manifest artifact。
- [ ] 6.2 从同一 session 的历史 Replay 验证研究摘要、完成态阶段事实、Tool 事实和 manifest 引用；确认前端通用工具卡在专属 Renderer 前仍能清晰降级展示。
- [x] 6.3 执行 Python 测试、受影响 Java 模块测试编译/测试、前端类型检查与 `git diff --check`；将既有无关 replay 测试阻塞与本变更结果分开记录。
