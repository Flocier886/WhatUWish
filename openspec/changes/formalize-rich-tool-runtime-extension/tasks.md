## 1. 实施前审计与基线

- [x] 1.1 只读审计 `D:\JavaStudy\ai-agent-master` 的 Report 与图片生成工具入口、输入输出、过程流、Artifact、专属投影和 Replay 形态，并在本 change 下记录简要对照结论；确认本期三个公共扩展点足够且不搬运业务实现。
- [x] 1.2 复核现有 DeepSearch 的过程事实、Artifact、Live、Replay、History Query 与前端展示调用链，列出本期迁移前后必须保持的事件、Artifact 与 observation 行为。
- [x] 1.3 为现有 DeepSearch 旁路行为补齐或确认定向 Java 回归基线，至少覆盖重复/乱序事件、提交后发布、Artifact 登记、Replay 插入与受控展示恢复。

## 2. Artifact 运行中登记边界

- [x] 2.1 在 `agent/runtime/artifact` 设计并实现运行中 Artifact 正式登记服务及最小请求/结果模型，复用既有 `ArtifactRuntimeDescriptor`、Artifact Ledger 语义、Registry 和 Runtime Event Mapper。
- [x] 2.2 为运行中登记补齐定向测试：稳定 Artifact 身份、metadata/hash/storage 事实保留、幂等账本与 Registry、提交后单次 `ARTIFACT_CREATED` 发布、文件内容访问链路兼容。
- [x] 2.3 将 DeepSearch 的 Artifact 跨语言输入收口在协议边界，直接完成字段校验与到 `ArtifactRuntimeDescriptor` 的映射；移除 DeepSearch 直接写 Artifact Repository、手写账本实体和手动发布 Artifact Event 的职责。

## 3. Rich Tool 过程事实与 Live 边界

- [x] 3.1 在 `ledger/service/rich` 建立通用 Rich Tool 过程事实记录命令、结果和服务，完成 Tool Invocation 范围内上游事件幂等、sequence 连续性、`runtime_event_ledger` 追加和提交后 `TOOL_PROGRESS` 发布。
- [x] 3.2 为公共过程记录补齐单元测试，覆盖重复事件、sequence 冲突/缺口、发布仅发生在提交后、受控 presentation 持久化与禁止字段不泄露。
- [x] 3.3 将 DeepSearch 的协议/研究阶段校验、Python execution ID 一致性和专属 `deep_search_execution` 状态推进保留在 DeepSearch 业务服务；改为调用公共过程事实记录与 Artifact 登记入口。
- [x] 3.4 清理 `DeepSearchRuntimeFactService` 中已迁出的 Ledger、Artifact、Live 基础设施职责，并调整工具装配与定向测试，确保 ReAct 终态 observation 与 Tool Invocation 生命周期保持不变。

## 4. Rich Replay 扩展与目录收口

- [x] 4.1 在 `ledger/service/replay/rich` 建立通用 Rich Replay Projection、Projector 合同与 Registry，并为多实现合并、空 Projection 与数据不完整语义建立测试。
- [x] 4.2 将 `DeepSearchRuntimeReplayProjector` 迁入 Replay Rich 扩展家族，使其仅过滤并恢复 `deep_search_stage` 事实；保留 DeepSearch Presentation Mapper 作为业务展示映射依赖。
- [x] 4.3 改造 `RuntimeHistoryQueryService` 使用 Rich Replay Registry，改造 `RuntimeReplayAssembler` 仅处理通用 Projection 与 `toolInvocationId`，删除公共层对 DeepSearch 具体 Projection/类的编译期依赖。
- [x] 4.4 补齐 History Replay 回归：DeepSearch Progress 在对应 Tool Result 前恢复、孤立已提交事实保留并标记不完整、未知/不匹配事件不被误投影为 DeepSearch。

## 5. DeepSearch 闭环回归与交接

- [x] 5.1 执行影响模块的 Java 定向测试与编译，覆盖 Artifact Runtime、Rich Progress、DeepSearch、Replay Assembler、History Query 与 Runtime Event；修复迁移引入的行为回归。
- [x] 5.2 确认 Runtime Event 与前端 Rich presentation 合同未改变；仅在 Java DTO/事件契约确有变化时执行相应前端定向测试或构建，不把本期扩成前端重构。
- [x] 5.3 使用用户已启动的虚拟机中间件完成一次范围受控的 DeepSearch 短链路 Live 回归，确认 Progress、正式 Artifact、终态 observation 和 History Replay 均可用；外部依赖波动时记录具体边界，不进行长时间重试。
- [x] 5.4 更新本阶段交接文档，记录已验证事实、未解决但不属于本期的问题、Master 双工具审计结论、目录/依赖约束与后续 Report / 图片生成分支的接入前提。
- [x] 5.5 运行 `openspec validate formalize-rich-tool-runtime-extension --strict` 与 `git diff --check`，人工复核变更只包含本阶段代码、测试、文档和必要 OpenSpec 工件。
