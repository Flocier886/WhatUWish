## 1. 展示契约与 Python 阶段事实

- [x] 1.1 审计 DeepSearch 阶段 SSE、来源、抓取和证据模型，定义仅含公开且受限字段的 presentation DTO 与边界常量。
- [x] 1.2 为搜索、选源、抓取、证据、artifact 和完成阶段发送版本化 presentation 数据，确保不发送网页正文、报告正文、prompt、原始响应、密钥或绝对路径。
- [x] 1.3 添加 Python 定向测试，覆盖展示字段、数量与长度上限、抓取失败和敏感内容拒绝。

## 2. Java 运行事实映射与发布

- [x] 2.1 扩展 TOOL_PROGRESS 传输模型，显式承载 presentation kind、schema version 与 presentation data。
- [x] 2.2 引入 DeepSearch 专属、强类型的阶段 presentation mapper，替换运行事实服务中的标量 data 白名单。
- [x] 2.3 调整 DeepSearchRuntimeFactService，使同一份受控 presentation payload 先持久化到 runtime_event_ledger、再在提交后作为 TOOL_PROGRESS 发布，并保持既有幂等和 artifact 登记语义。
- [x] 2.4 为 Java mapper 与运行事实服务添加定向测试，覆盖搜索、选源、抓取成功/失败、证据、artifact、完成、越界截断、敏感字段拒绝和重复事件。

## 3. Java 可读性整改

- [x] 3.1 将本轮 Rich Tool Runtime 服务、Repository 与 mapper XML 改为逐字段、逐条件的多行格式，不改变业务行为。
- [x] 3.2 审阅并整理本变更新增 Java DTO 与 mapper 的方法分解、命名和注释，确保事务边界与展示边界清晰。

## 4. 验证与交付

- [x] 4.1 执行 Python DeepSearch 定向测试和完整 Python 测试集。
- [x] 4.2 执行 Java DeepSearch Rich Tool 与 Runtime Fact 定向测试，并通过构建检查。
- [x] 4.3 运行一次真实 ReAct DeepSearch，核对 MySQL runtime_event_ledger 中的 presentation 事实与提交后 Runtime SSE 一致。
- [x] 4.4 运行 git diff --check，复核无页面正文或敏感原始数据进入运行事实，并更新任务状态。
