## 1. 连续历史模型与读取适配

- [x] 1.1 审核 `ExecutionLedgerReadService`、`ExecutionLedgerView` 及当前 `LedgerMemoryExtractor` 的字段可用性，确定 Run、Cycle、工具、artifact 与 orphan 历史的最小 memory 投影。
- [x] 1.2 在 `agent/runtime/memory` 建立职责清晰的连续 session history 内部模型或等价组装结构，保留每个投影项的来源指针并避免与 replay 模型重复建模。
- [x] 1.3 将 `LedgerMemoryExtractor` 改为一次批量读取 session 执行视图后构造有序 `Run -> Cycle -> Tool -> Artifact` 历史，排除当前 run，并对旧 payload 缺失和 orphan 关联实施受控降级。
- [x] 1.4 清理不再作为最终 prompt 主体的平铺候选列表、按类型抢占预算的选择逻辑及其无主调用，保留仍被其他正式链路使用的兼容代码。

## 2. 连续历史渲染与字符预算

- [x] 2.1 新增或重构连续 Run Block renderer，输出 Run 状态/结论、ReAct Cycle、LLM、工具参数摘要、observation/错误和 artifact 引用，确保 artifact 正文永不进入 prompt。
- [x] 2.2 将 memory 配置改为明确的 Ledger history 字符预算，默认设置为 12000 字符，并处理旧配置的兼容读取或迁移映射。
- [x] 2.3 重构 `MemoryInjectionBudgetPolicy` 或其替代策略：从最新到最早保留完整 Run Block，预算不足时淘汰较早 Run，而不是按字段平铺选择或裸字符串截断。
- [x] 2.4 实现单个最新 Run 超预算时的 Cycle/字段级语义降级：先省略最早 Cycle 的普通 LLM 文本，再压缩 LLM 文本和工具参数，优先保留 observation、明确失败和 artifact 引用，并显示省略标记。
- [x] 2.5 对所有 prompt 投影压缩路径进行审查，保证不会调用无语义 substring 截断，且不会修改 Ledger 完整 payload。

## 3. 被淘汰历史的高价值索引

- [x] 3.1 在完整 Run 选择完成后，仅遍历被淘汰的较早 Run，提取仍可复用 artifact 的稳定引用、名称和用途摘要。
- [x] 3.2 从被淘汰 Run 中提取具有明确 error 的 run/tool 失败经验，并限制其数量和字符预算。
- [x] 3.3 按 artifactId、来源 invocation 和失败来源去重索引，禁止普通 LLM 文本、泛化任务话术、成功摘要和 artifact 正文进入补充索引。
- [x] 3.4 将补充索引以独立、简洁区域附在连续主历史之后，并确保主历史未发生淘汰时不渲染该区域。

## 4. MemoryFacade 与运行时注入收口

- [x] 4.1 修改 `MemoryFacade`，使构建 AgentContext.memoryPrompt 时只消费 Ledger 连续历史及其补充索引，不加载、不合并、不回退注入 Redis 早期短期问答。
- [x] 4.2 保留 Redis 既有存储和必要兼容接口，不删除尚有调用方或未来长期记忆迁移价值的代码；为调整后的职责添加简短中文说明。
- [x] 4.3 审核 ReAct、Workflow、Auto、Flow、Fixed 等正式入口的 memory 注入，确保它们只使用统一 memoryPrompt，且不会将其重复写回 task、当前消息或运行时 memory。

## 5. 测试与验证

- [x] 5.1 新增连续历史单元测试：Run/Cycle/工具/artifact 顺序、当前 run 排除、完整 payload 优先和 orphan 降级均可验证。
- [x] 5.2 新增预算测试：最新完整 Run 优先、较早 Run 整块淘汰、超长最新 Run 的语义降级和禁止裸截断。
- [x] 5.3 新增补充索引测试：仅来自被淘汰 Run、artifact/失败双路径、去重、无普通 LLM 文本及 artifact 正文泄漏。
- [x] 5.4 新增 `MemoryFacade` 回归测试：Redis 有内容而 Ledger 为空、Redis 与 Ledger 同时有内容时，memoryPrompt 均不包含 Redis 问答。
- [x] 5.5 执行相关模块 Maven 测试，并进行至少一次真实 ReAct 跨 Run 验证，检查首轮 LLM 实际收到连续历史、可发现 artifact 引用且 Ledger 原始事实保持完整。
  - 已验证 artifact_save -> 跨 Run Ledger Memory -> artifact_read -> marker 返回；两条 Run 均为 COMPLETED。
