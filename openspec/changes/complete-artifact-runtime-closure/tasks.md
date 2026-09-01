## 1. 运行时与存储契约整理

- [x] 1.1 审计 `AgentContext`、`DefaultToolRunner`、`SummaryAgent`、ReAct 最终响应和现有 artifact recorder 的实际调用点，确认最终结果装配入口及现有重复/临时 artifact 路径。
- [x] 1.2 扩展 Java `ArtifactRuntimeDescriptor` 与 Python `ToolArtifact` 协议，统一 `artifactId`、`storageKey`、`storageRef`、文件大小、MIME、哈希、可见性、角色、来源和元数据字段；保留旧字段的读取兼容。
- [x] 1.3 清理 collector/recorder 中会截断持久化 artifact 事实或从普通 observation、普通 structured output 猜测 artifact 的逻辑；仅在 LLM formatter 层实施展示预算。
- [x] 1.4 增加 artifact storage 根目录、run 分区、保留期和读取预算的配置模型，并为本地实现定义可替换的 Java/Python 存储访问端口。

## 2. Python Artifact Storage 与工具迁移

- [x] 2.1 实现 Python artifact storage：创建按 session/run 隔离的稳定目录，原子保存或迁移文件，生成 `artifactId`、相对 `storageKey`、哈希和文件元数据，并区分临时文件与已登记 artifact。
- [x] 2.2 将 `artifact_save` 和 `file_write` 改为在文件成功写出后通过 artifact storage 返回完整的正式 artifact 描述，不再把临时绝对路径作为唯一引用。
- [x] 2.3 将 `skill_script_runner` 的生成文件扫描和暂存路径接入 artifact storage，确保多个声明字段引用同一稳定文件身份且不重复复制。
- [x] 2.4 改造 `artifact_read`，支持按 `artifactId`/`storageKey` 受控读取预览，返回包含文件身份、内容摘要和明确失败信息的 observation，且不声明新 artifact。
- [x] 2.5 实现已登记 artifact 与临时工作文件的清理策略，确保 run 收尾不会删除仍在保留期内的真实产物。

## 3. Java Artifact Runtime Registry

- [x] 3.1 新增 `ArtifactRuntimeSource`、`ArtifactRuntimeBinding` 和 `ArtifactRuntimeRegistry`，实现 run 独立登记、来源绑定、稳定 artifactKey、按 toolCallId/可见性查询及防御性查询视图。
- [x] 3.2 在 `AgentContext` 中初始化并暴露 registry 与当前 tool artifact source 的受控作用域，传播 run/session/request/trace/step/toolCall/toolName，避免不同 tool call 串用来源。
- [x] 3.3 将 `ArtifactRuntimeCollector` 调整为纯协议标准化组件：采集完整 descriptor、验证稳定存储身份、适配新旧 Python/skill 响应，并将去重职责迁移到 registry。
- [x] 3.4 实现 registry 去重规则：同一来源按 artifactId、storageKey 或 storageRef+fileName 去重；不同 tool call 的同名/同文件声明保留独立事实归属。
- [x] 3.5 为当前 registry 查询与 storage gateway 增加明确的异常和缺失引用处理，禁止回退到任意物理绝对路径或未登记 payload。

## 4. 工具执行、Observation 与 Ledger 时序

- [x] 4.1 重构 `DefaultToolRunner` 的执行后处理：先建立来源并登记 collector 描述符，再用 registry 生成最终 observation，随后写入 tool invocation ledger。
- [x] 4.2 将 `ArtifactRuntimeLedgerRecorder` 改为仅消费当前 registry binding 与已保存的 `ToolInvocationLedgerEntity`，按稳定 artifact 身份构造幂等键并写入完整 artifact ledger 事实。
- [x] 4.3 保持 artifact ledger 的 fail-open 与准入规则：已生成文件即使工具最后失败仍应落账；普通 LLM/tool 摘要、`artifact_read` 动作和 legacy pseudo artifact 均不得入账。
- [x] 4.4 实现 `ArtifactRuntimeFormatter`，为当前 tool call 的 visible artifact 追加包含 artifactKey、名称、类型、摘要和读取方式的 observation 段；设置条目和展示摘要预算但不修改 ledger 原文。
- [x] 4.5 验证 tool invocation ledger 保存的 `llmObservation` 与实际下一轮 ReAct 看到的 observation 一致，并保留完整原始 tool 结果/结构化事实在其既有 ledger 责任范围内。

## 5. 最终交付选择与结果装配

- [x] 5.1 在审计确认的 `SummaryAgent` 或 ReAct 最终响应装配入口注入 registry 的全部 visible output artifact 摘要和 `$$$` 选择协议，不新增未被主链路调用的空壳 agent。
- [x] 5.2 实现 artifactKey 选择解析器：仅接受本 run 已登记且 visible 的 `toolCallId::artifactId`，按输出顺序去重，忽略非法 key，并从最终文本剥离选择段。
- [x] 5.3 扩展最终执行结果 DTO，使文本总结、选中 `fileList` 与 `artifactRefs` 分离返回，并在没有有效选择时只对 visible output artifact 应用受控回退。
- [x] 5.4 将内部 artifact 与非 output artifact 排除在最终交付候选之外，同时保留其 registry/ledger 可追踪性。

## 6. Read-back 与历史 Replay

- [x] 6.1 实现 Java artifact 查询/读回服务：当前 run 优先由 registry 解析 artifactKey，历史 run 由真实 artifact ledger 解析 storage 元数据，再委托 storage gateway 按需读取。
- [x] 6.2 将 Java/Python `artifact_read` 对接到稳定存储引用，加入文件类型、预览长度、已删除和不可访问情况的受控 observation。
- [x] 6.3 新增 artifact replay resolver，从最终文本的选择协议和 artifact ledger 恢复 `summaryText`、`fileList`、`artifactRefs`；无选择段时仅以真实 visible output artifact 受控回退。
- [x] 6.4 确保 replay、memory 与 artifact 查询默认过滤 `deleted=true` 和 legacy pseudo artifact，且不从 tool summary、LLM 文本或 raw payload 推断文件。

## 7. 测试、回归与运行说明

- [x] 7.1 增加 Python artifact storage 测试，覆盖 run 隔离、稳定 key、元数据、重复声明、临时清理、登记后保留和按 key 读取。
- [x] 7.2 扩展 Java `ArtifactRuntimeLedgerTest` 或拆分专用测试，覆盖 registry 来源绑定、不同 run 隔离、同源去重、同名不冲突、失败工具的已生成文件和 fail-open 账本行为。
- [x] 7.3 增加 `DefaultToolRunner` 集成测试，验证登记 -> observation 注入 -> tool ledger -> artifact ledger 的严格顺序及 observation 一致性。
- [x] 7.4 增加 summary 选择、非法 key、内部 artifact、无选择回退、按 key 读回和历史 replay 的 Java 测试。
- [x] 7.5 回归 Python 工具协议测试、skill script runner 测试、现有 ledger/memory/run 生命周期测试和 Maven test-compile；记录需要的本地 artifact storage 配置与测试命令。
