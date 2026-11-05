# 4A 公域搜索增强交接

日期：2026-11-05。分支：`261105-flocier-multi-source-search-tools`。OpenSpec：`openspec/changes/enhance-public-web-search-4a/`，当前实施进度 **7/7**。本文件记录代码、离线验证与本机真实联网验收事实。用户最终审核尚未完成；未提交、推送或归档。

## 一、已经验证的完成事实

- 对照新版 master `WebSearchTool`，将 Grok server tool / `search_parameters`、GPT Responses `web_search_preview`、Exa `/search`、Tavily、Brave Web Search 的请求与引用解析适配到本站 Python `SearchProviderSet`。现有单 Tavily 配置仍可读取，多源配置按列表顺序控制普通 `web_search` 的失败切换。
- 普通 `web_search` 接受互斥的 `allowed_domains` / `blocked_domains`；Exa、Tavily、GPT 使用上游过滤字段，Brave/Grok 使用 `site:` 查询语法，所有返回链接再次按域名边界筛选。正常响应但无来源或摘要时返回空结果；GPT/Grok 原生摘要会保留，摘要无引用时继续查找有链接的 Provider，最终仍无链接则明确标记无引用。上游故障仍返回可解释错误类别和失败序列。保留标题、URL、摘要、Provider 和 LLM observation。DeepSearch 继续使用原并发聚合入口，不改已有选源、抓取、证据与 Rich 投影。
- `web_fetch` 增加可选 `prompt`，先持久化完整提取正文为 `web_page/source` Artifact，再复用现有 OpenAI-compatible DeepSearch 模型连接做有界提炼。提炼请求沿用 master `WebFetchTool.applyPromptToContent` 的完整英文用户 prompt，最多提供 100000 字符正文；提炼上限 90 秒、1500 输出 token、无重试。模型失败保留原文 Artifact，observation 明确标记降级并给出受限原文摘录。无 prompt 调用仍走原路径。
- Java 工具目录已公开两个域名过滤字段和 `web_fetch.prompt`；配置示例列出 master 顺序的 Grok、GPT、Exa、Tavily、Brave endpoint/model/key 占位，未写入真实密钥。
- 用户提供的 Exa、Brave、GPT 凭据已放入被 Git 忽略的 `ai-agent-station-study-tools-python/config/application.local.yaml`；原 Tavily 密钥继续复用。实际启用顺序为 GPT → Exa → Tavily → Brave，GPT 模型为 master 默认的 `gpt-4.1`；未配置 Grok。`git check-ignore` 和配置解析均已验证，凭据不写入本文件。
- 真实普通搜索未带过滤时选中 GPT Responses `web_search_preview`，得到搜索摘要及 3 个引用 URL，说明该中转站支持原生搜索。带 `allowed_domains=python.org` 时，该中转站对 master 的 `filters` 参数返回 HTTP 400 `Unsupported parameter 'filters'`；本站按顺序切换到 Exa，返回 3 个符合域名边界的来源。此网关限制不代表 GPT 无过滤条件时不可用，也不能宣称该网关支持 GPT 原生域名过滤。
- Exa 与 Brave 独立真实请求均返回 3 个来源及摘要。四源 DeepSearch 搜索聚合得到 4 个去重来源、多个 Provider 归属，`providerFailures=[]`。限额 DeepSearch 真实 SSE 产生 progress、artifact、result，终态 `completed`，3 个来源和 1 个 Artifact（`054bafa3386d4cfbbe18ae4d7bd0d151`）。该次结果的 `evidenceCount=0`，只证明搜索和有限抓取链路可运行，不作为完整证据综合质量的证明。
- 真实 `web_fetch.prompt` 抓取公开官方网页并经现有模型提炼成功；原文登记为 S3 source Artifact `ffbf055228054633a4a2b968f1000b96`，`extractDegraded=false`。Agent `web_search` Run `100c6c00-88e2-4f1f-bd45-41d3cb3a9a03` 完成，Live 工具 observation 含引用 URL，Replay 可读同一工具结果及 URL。Agent `web_fetch` Run `fdd720e5-db49-4574-adc2-ba46b33f94d4` 完成，Live 发布 source `ARTIFACT_CREATED`，Replay 工具 observation 保留 source Artifact ID。
- 本轮虚拟环境定向回归 **83/83 通过**，覆盖搜索 Provider、网页抓取、DeepSearch SSE、工具观察与 Java 工具配置合同。OpenSpec `--strict` 校验与 `git diff --check` 通过。

## 二、本阶段尚未完成及完成条件

- OpenSpec 任务已实施 7/7；目前等待用户审核本阶段功能与代码，并决定提交、推送或归档。真实验收覆盖已配置的 GPT、Exa、Tavily、Brave；用户明确不配置 Grok，因此 Grok 仅有离线协议测试，不属于本次真实验收结论。
- 上述 GPT 中转网关不支持带 `filters` 的搜索请求，域名过滤依赖后续 Provider 失败切换。若未来必须由 GPT 原生执行域名过滤，需要换用兼容该参数的上游后单独复验。

## 三、执行中发现但不属于本阶段解决范围的问题

- 两个 Agent Replay 的 `dataIncomplete=true`。首个只有工具调用、没有可展示正文的 LLM 回合触发 `RuntimeReplayEventMapper.requiredText` 的通用占位和不完整标记；工具 observation 本身可回放。这是现有 Replay 完整度语义问题，不由 4A 搜索工具造成。
- `web_fetch` 原文 Artifact 的角色为 `source`。Live 的通用登记器发布其 `ARTIFACT_CREATED`；历史 `ReplayProjector.isReplayVisible` 只投影 `output`，因此 Replay 无该 Artifact 事件，ToolResult 的 `artifactIds=[]`，但 observation 保留 source Artifact ID。按现有 source/output 分层不把来源原文当交付文件；Live/Replay 对 source 事件的展示差异需在后续运行过程体验阶段单独评估。

## 四、已修复且不应重复挂账的中间故障

- 新 `web_search` 顺序入口使旧 observation 测试替身和 metadata 断言失配，已同步更新并通过该定向断言。
- 网页抓取测试曾受本机 S3 私有配置影响，已在相关测试进程隔离后通过；未改动用户本机配置。
- 曾将“所有 Provider 正常返回空结果”误归为上游失败，已修正为空搜索结果并增加离线回归。
- 先前全局 Python 环境缺少 `fastapi`、`boto3`；改用项目 `.venv` 后 DeepSearch SSE 测试可收集，真实 S3 source Artifact 登记与网页提炼也已验证，不再把依赖缺口挂为待办。
- 两条 DeepSearch 工具描述合同断言仍要求旧式 `report_tool.inputArtifactIds` 手工转抄，与现有 Report 自动选择当前 Run 研究材料的合同不符；已将断言更新为当前业务级交接语义，dev/test 两份配置均通过复测。

## 与 master 的适配点

master 普通搜索是 Java 工具，本站普通搜索与 DeepSearch 共用 Python Provider，因此将协议、参数和优先级语义逐项转写到 Python 适配器；它们不是逐字复制的 Java 类。master `WebFetchTool` 在 Java 抓取后使用小模型提炼；本站 Python 工具必须先登记 source Artifact，故在 Python 复用已有模型客户端，并直接沿用 master 的完整提炼 prompt。`web_fetch.prompt` 保持可选，避免破坏现有无 prompt 调用。GPT/Grok 的原生摘要现在也被保留；本站额外将无引用摘要明确标为不可作为引用来源。本站的域名结果二次校验比 master 更严格，以满足 4A 的过滤合同；master 只向上游传过滤条件，不验证返回 URL 是否匹配。
