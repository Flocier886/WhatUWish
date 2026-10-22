# DeepSearch 简化阶段交接

> **当前权威更新（2026-10-22）**
>
> 本文以下内容以本节为当前窗口的交接入口。新版 master 章节研究对齐变更
> `align-deepsearch-with-master-chapter-research` 已完成实现与定向回归，但尚未提交、推送或归档。
> 真实公开任务只完成了部分链路验收，不能把它误记为完整的章节 Live/Replay 验收。

## 章节研究对齐阶段已验证的完成事实

- Python DeepSearch 已优先使用新版 master 风格的章节结构规划：每个章节拥有稳定 ID、标题、研究任务、顺序和自己的搜索 query；规划为空或非法时回退到单个有界兼容章节。
- 章节之间受本项目并发上限约束并行执行；章节内部的 query 并行搜索，候选来源按 URL 去重，抓取结果和摘要始终保留 `chapterId` 关系。单章节失败不会清空其他章节的来源或摘要。
- 已搬运并适配 master 的章节结构、章节摘要和章节反思 Prompt。反思只在兼容回退或显式轻量反思配置开启、且本章仍有预算时执行；补查 query 继续绑定本章并受去重和预算限制。
- 最终 Writer 输入已改为有序章节标题、章节任务、章节 query、章节摘要及来源 ID/标题/URL；不会再把所有抓取正文拼成一个全局 Writer 材料。最终章节合并遵循 master 当前真实实现的确定性拼接思路，没有额外创造新的 Writer 层。
- Artifact payload、最终结果来源目录和章节来源关系保留在 Python 交付边界内；现有 `search_results.v1`、`fetch_results.v1`、`artifact.v1`、`completed.v1` Rich presentation 合同继续复用，没有新增未经验证的章节专属公开 presentation。
- 已完成章节规划、章节/query 并发、章节摘要、Writer 输入隔离、来源追溯、章节失败隔离、Writer/最终合并失败降级、取消、预算和兼容回退测试。OpenSpec 任务 1.1 至 5.3、5.5 均已完成。
- 定向验证结果：Python DeepSearch/SSE `16 passed`；Python 全量 `126 passed, 1 skipped, 8 failed`，失败均为当前机器私有 S3/MinIO 配置污染既有 Local Storage 假设或既有工具配置合同问题；Java DeepSearch/Rich Tool/Runtime Fact 定向测试 `19 passed`；前端相关定向测试 `19 passed`。
- 2026-10-22 真实公开研究请求返回 HTTP 200，并依次产生 `research_started`、`search_started`、`search_completed`、`fetch_started`、`fetch_completed`、`artifact_created`、`research_completed` 和 `result`；有 Artifact，终态为 `terminal_partial` / `partial_success` / `evidence_limited`。这证明 Python 搜索、抓取、Artifact 和部分交付链路可运行，但不等同于完整研究成功。
- 2026-10-22 使用本机旧兼容配置 `gpt-5.5` 的真实公开请求复现了 `deep_search_writer_upstream_unavailable`；请求仍产生完整搜索/抓取事件和 1 个 Artifact，并以 `terminal_partial`、`source_materials` 受控降级，没有伪造完整报告。
- 2026-10-22 未修改持久配置，仅通过临时进程环境覆盖 `DEEPSEARCH_LLM_MODEL=gpt-6-sol` 并启动 `18082` 服务，执行 4 个明确研究维度的 `standard` 公开任务。请求返回 HTTP 200，事件顺序包含 `research_started`、`search_started`、`search_completed`、`fetch_started`、`fetch_completed`、`artifact_created`、`research_completed` 和 `result`；规划阶段及运行阶段均报告 `chapterCount=4`，最终来源关联到 3 个章节，共 48 个来源，生成 1 个 Artifact，终态为 `completed` / `terminal_completed` / `evidence_sufficient`，`limitationCount=0`。这验证了新版模型配置下的多章节规划、章节来源关系、最终交付和 Artifact 成功路径。
- 上述临时服务已关闭，原 `18081` 服务未被修改；验收过程中没有输出研究正文、完整 Prompt、凭证或内部存储字段。

## 章节研究对齐阶段尚未完成及完成条件

- OpenSpec 任务 5.4 已完成主要真实验收，但仍保留一个明确边界：本次已验证 Python Rich Live SSE、成功多章节任务、Artifact，以及 `gpt-5.5` Writer 上游不可用时的最终合并受控降级；Java Live/History Replay 的同一运行回放依赖既有阶段交接中的真实证据和定向回归，本次未重新启动 Java 应用重复执行；单个章节失败也仍以 Python 注入测试验证，未伪造成公开网络故障。若用户要求把这两项也算作本变更的全新端到端证据，需要在可控 Provider/抓取替身和已连接 Java Ledger 的环境下另做一次验收。
- Python 全量回归仍未完全绿。需要隔离本机 S3/MinIO 配置后重跑受影响测试，区分环境污染与本次代码回归；不得为通过本阶段而修改 Artifact Storage 语义。
- 用户审核前不得提交、推送或归档；审核重点包括 master Prompt/调用顺序是否按预期搬运、章节摘要是否足以支撑最终报告，以及真实部分交付是否符合产品预期。

## 本阶段执行中发现但不属于本阶段解决范围的问题

- 当前 Rich presentation 只汇总章节结果，没有新增章节进度 kind；如果后续产品确实需要逐章节展示，应单独立项并先定义后端拥有的版本化 presentation 合同，不在 Python 内部状态上直接做前端猜测。
- 真实请求的 `terminal_partial` 只说明本次研究结果受限，不能单独区分是章节材料不足、上游 Writer 失败还是公开来源质量不足；后续应依据受控 `stopReason`、限制和运行事实分类，不用泛化“搜索失败”。
- Python 内部章节并发与 Java 主 Agent 同一 ReAct step 的多工具并发仍是两个独立问题；后者不属于本变更。

## 本阶段已修复且不应重复挂账的中间故障

- 旧全局 `_next_query`、`_search`、`_fetch`、`_round_limit` 主链已删除或收口到章节流程；不要按旧单主链清单重复恢复这些方法。
- 初始设计曾考虑新增最终 LLM merge 层；核对新版 master 后已确认其 `merge_chapters()` 是确定性章节顺序合并，本项目已按该事实实现，没有继续增加多余 Writer 层。
- 章节字段仅作为 Python 内部状态和受控来源关系存在；Java/前端继续消费既有 Rich Runtime 投影，不把 `ChapterState`、原始正文、Prompt、模型响应、storage locator 或完整材料暴露到公开事件。

## 已验证的完成事实

- DeepSearch Python 主链已纠正为：master 两步查询需求分析/互补查询拆分、并发搜索、URL 去重、偏好域与域名多样性排序、有界安全抓取、master reasoning 有限补查、master answer 一次来源综合、Markdown Artifact 交付。
- `quick/standard/deep` 分别保持 `1/2/3` 轮检索机会与 `3/5/3`、`6/6/5`、`10/8/8` 的总查询数/候选数/抓取数预算；不恢复旧 Planner、Coverage、Ground 或 Gap 状态机。
- Writer 使用隔壁 master `deepsearch.yaml#answer_prompt` 的完整原文，仅渲染 `response_length`、`sub_qa`、`current_time`、`query` 四个占位符；已通过逐字对比校验，运行时代码不依赖隔壁项目路径。
- Writer 成功时返回 `terminal_completed`；Writer 失败但已有抓取来源时生成确定性来源材料包并返回 `terminal_partial`，不会将抓取材料清空。失败码细分为超时、传输失败、认证失败、上游不可用、HTTP 异常、无效响应和空响应，终态与来源材料只保留受控分类。
- Writer 默认配置已收口为 `240s` 单次超时、`0` 次自动重试、`3200` 输出 token、`48000` 字符材料上限；2026-08-31 已确认当前本机加载结果与该值一致。
- 2026-08-31 已纠正此前把 DeepSearch 过度收缩为“规则查询 + 最终 Writer”的错误：当前直接迁入 master 的 `query_decompose_think_prompt`、`query_decompose_prompt`、`reasoning_prompt` 与 `answer_prompt` 四个实际生产 Prompt。`quick/standard/deep` 分别允许最多 1/2/3 轮检索；后续轮次仅在 reasoning 输出未覆盖且给出新的 `rewrite_query` 时执行。该循环仍由单个 `DeepSearchService` 承担，不恢复旧 Planner/Ground/Coverage/Gap 节点和目录。
- `app/research/` 和 `app/deepsearch/nodes/` 的源码已删除；Report、Image Generation 的通用模型和受控 HTTP 错误摘要已迁移到 `app/runtime/`。
- 新配置段为 `deepsearch-runtime`，加载器优先该段，缺失时兼容旧 `research-runtime`。
- 2026-08-31 Writer/配置/Java 工具合同定向回归共 `18 passed`；前端 DeepSearch 展示与运行节点定向回归共 `16 passed`。
- Java 的 DeepSearch observation 已按“来源材料”而非“已核验证据”描述新运行，并区分候选来源数与成功抓取来源数；旧 `source_selection` 与 `evidence_summary` mapper 分支保留给历史 Replay。

## 本阶段尚未完成及完成条件

- Java 定向测试尚未执行。完成条件：在不执行 `mvn install`、不下载依赖的前提下，用已有本地环境完成 DeepSearch Tool/Presentation Mapper 相关测试，或由用户通过正常 Application 启动完成契约验证。真实请求还必须确认：DeepSearch 返回 Artifact 后，如后续目标为正式报告，ReAct 直接调用 `report_tool(inputArtifactIds=[...])`，不会反复调用 `artifact_read`、不会回传或猜测 `storageKey` / `storageType`。
- 真实 Runtime 验收尚未执行。完成条件：用公开研究请求验证 Search、Fetch、Writer 成功、Artifact、Live、History Replay；另需以受控 Writer 故障验证 `terminal_partial` 仍交付来源材料。
- Python 全量回归尚未完全绿。2026-08-31 在当前开发机直接执行结果为 `107 passed, 1 skipped, 11 failed`；11 项均因本机私有 S3/MinIO 配置使原本假定 Local Storage 的 Artifact 测试进入 S3 后端，失败项见下节。

## 执行中发现但不属于本阶段解决范围的问题

- `test_s3_active_mode_should_fail_closed_when_configuration_is_incomplete` 会读取开发机 `application.local.yaml` 中的真实 S3/MinIO 配置。该测试仅清理环境变量、不隔离本地 YAML，因此无法构造“缺少 S3 配置”的前提；这属于既有测试隔离问题，不修改 Artifact Storage 逻辑。
- `app/research/__pycache__` 与 `app/deepsearch/nodes/__pycache__` 是 Python 运行缓存。源码已删除；当前环境拒绝递归删除命令，缓存不会被 Git 跟踪或被 Python 作为包源码导入。

## 已修复且不应重复挂账的中间故障

- 2026-08-31 真实 Runtime 曾在 DeepSearch 已返回来源材料 Artifact 后，连续调用 `artifact_read` 并复制内部存储字段，最终耗尽 ReAct 步数而未调用 Report。初步将路由规则写进全局 ReAct 首轮/续轮提示是错误处理，已撤销。审计确认根因在通用 `artifact_read`：它作为裸 Python Tool 直接透传，LLM observation 回显 `storageType` / `storageKey`，且缺少类似 `ReportInputArtifactResolver` 的 Java 侧账本解析、归属校验与内部 locator 隔离。后续应在通用 Artifact Read 适配边界实现修复；DeepSearch 的专属 observation 只保留其自身来源材料、Artifact ID 和限制说明，不能承担通用文件访问治理。
- 新增 `RuntimeModel` 时一度遗漏已有 `ToolContext`、`ToolExecuteRequest`、`ToolArtifact` 与 `ToolExecuteResponse`，导致 Artifact Storage 导入失败；已完整恢复原有运行时协议模型。
- 初版新测试直接调用真实 Artifact Storage，污染全局存储运行时缓存，导致后续测试错误走 S3；已改为替身 `persist_text`，不再产生存储配置副作用。
- 2026-08-31 真实 Runtime 发现 Writer 在抓取结束后约 123 秒才降级为来源材料包；结合当时生效的 `60s` 超时与 `1` 次自动重试，已确认是两次短预算 Writer 请求耗尽，而不是 Java Rich SSE 的 25 分钟 HTTP 时限。该问题已通过单次 `240s` 预算、取消自动重试和受控失败码修复，尚待用户重启服务后的真实上游验收。
