# DeepSearch 简化阶段交接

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
