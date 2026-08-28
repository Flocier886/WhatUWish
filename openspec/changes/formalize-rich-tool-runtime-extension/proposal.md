## Why

DeepSearch 作为首个 Rich Tool 已打通 Python 长任务、运行事实、Live SSE、History Replay 与 Artifact 交付闭环，但首个垂直实现仍将部分 Ledger、Artifact、Live 与 Replay 基础设施职责放在 DeepSearch 业务包中，同时公共回放层直接依赖 DeepSearch 类型。继续以该形态接入 Report 和图片生成会复制旁路逻辑、混淆目录职责，并使公共层随具体工具数量增长。

本变更在第二、第三个 Rich Tool 开发前，将已验证的 DeepSearch 闭环收口为可扩展的公共 Rich Tool Runtime，保持现有用户可见行为与安全边界不回归。

## What Changes

- 新增 Rich Tool 通用过程事实记录边界：公共层负责已提交过程事实的幂等、调用内顺序、持久化与提交后 Live `TOOL_PROGRESS` 发布；DeepSearch 仅保留其协议校验、研究阶段语义、专属执行投影和展示映射。
- 新增 Artifact 运行中正式登记入口：统一完成 Artifact Ledger 登记、当前 Run Registry 绑定与提交后 `ARTIFACT_CREATED` 发布，消除 DeepSearch 直接写 Repository、手工组装账本与手动发布事件的旁路。
- 新增 Rich Tool Replay 扩展合同与注册机制：History 与通用装配层仅依赖抽象 Rich Projection，DeepSearch 成为首个注册实现；不再让 `RuntimeHistoryQueryService` 或 `RuntimeReplayAssembler` 直接依赖 DeepSearch 类型。
- 调整 DeepSearch 文件归属：在工具协议边界直接校验跨语言输入并构造正式 `ArtifactRuntimeDescriptor`，Artifact、Ledger、Live、Replay 的公共实现回归各自板块；不进行无关目录搬迁或为单个类滥建目录。
- 迁移既有 DeepSearch 到新边界，并以现有 Live、Replay、Artifact、受控 observation 与文件访问闭环做回归验证。
- 在编码前审计 `D:\JavaStudy\ai-agent-master` 的 Report 与图片生成工具真实接入形态，仅用其验证本次公共扩展点是否足够；本变更不实现这两个工具。
- 在定向自动化回归后，利用已启动的虚拟机中间件完成一次短链路 DeepSearch Live 回归，验证功能未丢失；不将本阶段扩大为耗时的全量业务验收。

## Capabilities

### New Capabilities

- `rich-runtime-progress-recording`: 为任意 Rich Tool 提供受控过程事件的持久化、顺序、幂等与提交后 Live 投影能力。
- `runtime-artifact-inflight-registration`: 为长任务运行中产生的正式 Artifact 提供统一登记、运行期绑定和事件发布能力。
- `rich-runtime-replay-extension`: 为 Rich Tool 过程事实提供可注册、可过滤、与通用 Replay 时间线合并的回放扩展机制。

### Modified Capabilities

无。本变更保持既有 Runtime Event、Artifact Content Access 与前端展示对外合同的可观察语义；调整的是内部职责边界和依赖方向。

## Impact

- 受影响的 Java 领域模块包括 `agent/runtime/agent/tool/rich/deepsearch`、`agent/runtime/artifact`、`agent/runtime/event`、`ledger/service`、`ledger/service/replay` 及 History Query 应用服务。
- 现有 `runtime_event_ledger`、`artifact_ledger`、`deep_search_execution`、Tool Invocation Ledger 继续承担既定权威职责；默认不新增数据库表或迁移。
- 现有 DeepSearch Python 协议、公开 Runtime Event / History DTO、Artifact metadata/preview/download API 与前端 `presentation.kind + presentationSchemaVersion` 消费规则必须保持兼容。
- 后续 Report 与图片生成分支将依赖本变更沉淀的扩展点，但不属于本变更交付范围。
