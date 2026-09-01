## Why

“调研与报告交付助手”的后续 Rich Tool 需要基于真实、可追溯的网页来源工作。当前 Python `web_search` 只返回占位链接，`web_fetch` 对 URL、重定向、目标地址、响应大小与内容类型缺少运行时安全边界，Java 开发/测试配置也未暴露真实搜索能力。因此当前 ReAct 无法可靠地完成真实来源检索，后续研究证据清单、报告交付和前端来源展示没有可信基础。

本变更是分阶段开发的第一阶段，只建立“真实检索 + 安全抓取”的 Python Runtime 基础，不提前实现完整研究编排、报告生成或专属前端工作台。

## What Changes

- 将 Python `web_search` 从占位实现升级为可配置的真实 Search Provider 适配能力；首版提供一个 HTTP Search API Provider，实现通过环境变量选择 Provider、配置凭证和超时，未配置时返回明确业务错误而非伪造结果。
- 定义稳定的搜索命中结构：标题、规范 URL、摘要、域名、来源 Provider、排序位次与可选时间信息；LLM observation 只保留预算化候选摘要。
- 重构 Python `web_fetch`：仅允许 HTTP(S)，在初始请求和每次重定向后拒绝本机、私网、链路本地、保留地址等 SSRF 目标；限制响应大小、允许的文本 MIME 类型、超时和正文预览长度。
- 保持普通搜索候选、抓取正文与正式 artifact 的职责分离：本阶段不默认将任意搜索或网页正文登记为 artifact；后续 `research_gather_tool` 只将被选择的证据清单保存为 artifact。
- 同步 Java 开发/测试工具配置，使 `web_search` 与 Python 注册表一致并可由研究运行配置启用；本次不增加 Java Rich Tool Adapter、专属 ToolOutput 表、SSE 研究阶段或前端页面。
- 为 Python Provider 解析、安全 URL 校验、重定向、大小/MIME/超时失败语义补测试；为 Java/Python 配置一致性补回归验证。

## Capabilities

### New Capabilities

- `research-retrieval-foundation`: 为调研类任务提供真实、可配置的网页检索与安全正文抓取基础，并输出稳定、适合 ReAct 下一步决策的来源摘要。

### Modified Capabilities

- 无。现有 OpenSpec 主规格尚未定义网页检索与抓取能力；本次以新增规格建立后续研究助手的基础契约。

## Non-goals

- 不实现 `research_gather_tool`、查询规划、证据筛选、覆盖度判断或 `research_evidence_manifest`。
- 不实现 `research_report_tool`、Markdown/HTML/PPT 报告生成或引用质量门。
- 不实现 Python 内部 LLM 调用 Ledger、子 Agent、Plan-Execute 或 Skill 子执行区。
- 不实现来源专属前端 Renderer、下载/预览 URL、对象存储或长期 RAG。
- 不默认将完整网页正文、原始 Provider 响应或本地存储路径经 SSE/Replay 下发。

## Impact

- Python：`app/tools/web_search.py`、`app/tools/web_fetch.py`、Tool Registry、环境配置/README、单元测试与 HTTP 模拟测试。
- Java：`application-dev.yml`、`application-test.yml` 的 Python Tool 元数据和研究运行可用工具配置；可能需要现有配置一致性测试更新。
- Runtime：普通 `web_search` / `web_fetch` observation 将更有信息密度，不能破坏既有工具响应、ledger 与 artifact collector 契约。
- 运维：部署环境需要为选定的 Search Provider 配置 Provider 名称、API Endpoint、凭证和超时；缺少凭证时必须明确失败。
