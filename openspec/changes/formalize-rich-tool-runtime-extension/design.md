## Context

DeepSearch 已作为首个 Rich Tool 打通“Python SSE -> Java 过程事实 -> 提交后 Live SSE -> History Replay -> Artifact 交付”的垂直闭环。该闭环验证了运行事实、展示投影和文件交付的产品价值，但当前 `DeepSearchRuntimeFactService` 同时承担 DeepSearch 协议、专属执行状态、`runtime_event_ledger`、Artifact Ledger、运行期 Artifact Registry 和 Runtime Event 发布；`RuntimeHistoryQueryService` 与 `RuntimeReplayAssembler` 又直接依赖 DeepSearch 类型。

这种形态在仅有一个 Rich Tool 时可以工作，但 Report 和图片生成接入后会造成每个工具重复 Artifact/Live/Replay 旁路，或使公共层不断 import 具体工具。项目已存在明确的 Artifact、Ledger、Runtime Event、Replay 与 Tool 业务目录，本变更必须恢复这些职责边界，而不是建立另一个包罗万象的 Rich 目录。

本阶段只优化 Java Rich Tool Runtime 并迁移既有 DeepSearch。Report、图片生成及其业务逻辑、页面和独立工作台由后续独立分支实现。实现开始前会审计 `D:\JavaStudy\ai-agent-master` 的两个工具，确认本次抽象覆盖真实接入形态，但不会搬运或实现其业务代码。

## Goals / Non-Goals

**Goals:**

- 让 Rich Tool 只拥有协议、业务阶段语义、专属执行状态、展示映射与 ReAct observation；让 Ledger、Artifact、Live、Replay 公共职责回归相应板块。
- 提供可供后续 Rich Tool 复用的过程事实记录、运行中 Artifact 登记与 Replay 扩展点。
- 让 DeepSearch 成为第一个通过公共入口工作的 Rich Tool，保持现有 Live、History Replay、Artifact、文件访问和 observation 行为。
- 以目录与依赖约束防止公共层认识具体工具，也防止具体工具直接操作公共 Repository 或自行发布通用 Runtime Event。
- 完成定向自动化回归，并在已启动的虚拟机中间件上执行一次短链路 DeepSearch Live 验证。

**Non-Goals:**

- 不实现 Report、HTML/PDF 输出、图片生成、图生图、图片工作台或其专属表。
- 不重写 DeepSearch 的检索、抓取、证据、Prompt 或研究质量策略。
- 不改变 Runtime Event 对外 DTO、Artifact Content API、前端 `presentation.kind + presentationSchemaVersion` 消费合同，默认不新增数据库表或迁移。
- 不把普通 `ToolReplayProjector` 与 Rich Tool 多阶段 Progress 强行合并为同一个继承层级。
- 不做无关的全项目目录美化、单文件子包化或批量重命名。

## Decisions

### 1. 以“稳定职责所有权”而非“调用位置”决定目录

目录按类对外提供的稳定能力与权威语义划分，不能因为一次 Rich Tool 流程访问了某个领域对象，就把那个领域的服务搬入 `deepsearch`；同样不能为了表面整齐把一个事务流程拆成大量单类目录。

目标归属如下：

```text
agent/runtime/agent/tool/rich/deepsearch/
  DeepSearchTool、HTTP Client、DeepSearch 协议校验、研究阶段语义、
  DeepSearch 专属执行状态、Presentation Mapper、ReAct observation

agent/runtime/artifact/
  ArtifactRuntimeDescriptor、运行中 Artifact 注册、Registry 绑定、
  Artifact Ledger 语义与 ARTIFACT_CREATED 发布

ledger/service/rich/
  Rich Tool 通用过程事实记录、幂等、调用内顺序、持久化事实

ledger/service/replay/rich/
  Rich Replay 合同、Registry、通用 Projection；
  具体 DeepSearch Replay Projector 可位于其 deepsearch 子包

agent/runtime/event/
  已有 RuntimeEventMapper、RuntimeEventPublisher 与通用时间线装配
```

Python 的 Artifact JSON 是不可信跨语言输入。DeepSearch 在协议边界完成字段读取、类型归一化和业务校验后，直接构造项目内唯一正式运行时 Artifact 模型 `ArtifactRuntimeDescriptor`；字段完全重叠的工具专属 Artifact DTO 不应保留。`deepsearch/protocol/` 只在未来确有独立协议对象组时建立。

替代方案是保留所有跨领域协调在 `deepsearch` 目录，或把所有 Rich 代码放入一个新的大目录。前者会继续复制基础设施，后者会模糊 Artifact/Ledger/Event 的所有权，均不采用。

### 2. 运行中 Artifact 使用 Artifact 模块的统一登记入口

新增 Artifact 模块拥有的登记服务，输入为 Tool Invocation 关联、`ArtifactRuntimeSource` 与已校验的 `ArtifactRuntimeDescriptor`。它在当前事务中完成：语义校验、幂等 Artifact Ledger 登记、当前 Run Artifact Registry 绑定，并在提交后通过既有 `RuntimeEventMapper` / `RuntimeEventPublisher` 发布 `ARTIFACT_CREATED`。

DeepSearch 仅负责将自己的 `artifact_created` 上游事件校验并映射成 descriptor；不得直接依赖 `IArtifactLedgerRepository`、手工构造 `ArtifactLedgerEntity`、注册 Registry 或发布通用 Artifact Event。重复事件必须不产生重复账本行、重复 Registry binding 或重复用户事件；metadata、hash、storage 定位和已有 Artifact 准入语义不得丢失。

普通工具的“工具终态后批量收集 Artifact”路径继续存在。新入口解决的是 Rich Tool 在工具尚未结束时就需要正式交付 Artifact 的场景，二者共享同一 Artifact Runtime 模型和 Ledger 语义，而不是互相替代。

### 3. Rich Progress 记录作为 Ledger 服务，复用既有 Event 发布能力

新增 `ledger/service/rich` 的公共过程记录服务。Rich Tool 先执行业务协议/阶段校验并产生受控的过程命令；公共服务在同一 Tool Invocation 范围内检查上游事件身份幂等与 sequence 连续性，追加 `runtime_event_ledger`，并在事务提交后通过既有 Event Mapper/Publisher 发送 `TOOL_PROGRESS`。

DeepSearch 的研究阶段白名单、Python execution ID 一致性、专属 `deep_search_execution` 状态推进和 `presentation` 数据映射仍由 DeepSearch 业务服务负责。公共记录服务不解析 DeepSearch 动态 JSON，不定义其阶段名，也不存储网页正文、Prompt、模型原始响应、路径、`storageKey`、`storageRef` 或 Artifact 正文。

替代方案是把“持久化后发布”全部拆到 Event 包。该方案会让 Event 模块反向拥有 Ledger 去重和事务语义；本项目中该能力的主语是追加式账本事实，因此归 Ledger 服务，发布仍复用 Event 模块。

### 4. Rich Replay 使用独立扩展合同，而非继承普通 Tool Replay

普通 `ToolReplayProjector` 的输入是单次 Tool Invocation，输出是一条基础工具回放条目；Rich Tool 过程回放的输入是一组已提交的阶段事实，输出是 `0-N` 条 `TOOL_PROGRESS`。两者粒度不同，因此新增并行的 Rich Replay 合同和 Registry。

`RuntimeHistoryQueryService` 向 Registry 请求所有适用于当前 Run 的 Rich Projection；`RuntimeReplayAssembler` 只接收通用 Projection，按 `toolInvocationId` 将 Progress 插入对应 `TOOL_RESULT` 前并重新编号，不 import DeepSearch 或未来工具类。每个 Projector 必须按自己的 `eventType` 过滤事实，例如 DeepSearch 仅处理 `deep_search_stage`，避免第二个工具的事件被误恢复为 DeepSearch。

具体 DeepSearch Replay Projector 物理归属在 Replay Rich 扩展家族；其恢复展示数据时可调用 DeepSearch Presentation Mapper。这样“回放”属于 Replay 板块，“DeepSearch 如何解释自己的展示数据”仍属于业务板块。

### 5. 迁移采用同提交的行为回归，不引入双写长期兼容

迁移先创建公共入口和覆盖行为的定向测试，再让 DeepSearch 改用新入口，最后删除或降级重复的旁路组装。迁移完成后不存在“新旧两套 Rich Artifact/Replay 路径同时长期生效”的兼容层。

本变更不改变数据库表结构。现有 `runtime_event_ledger.eventType` 是当前 Rich Projector 的过滤键；若 Master 审计证明未来工具无法用独立事件类型安全区分，记录为后续变更的明确决策，而不是在本阶段预先添加未使用字段。

### 6. Master 审计与 Live 验证保持短而有证据

实施开始前，审计隔壁 Master 的 Report 与图片生成工具入口、输入输出、过程流、Artifact 形态、专属投影与 Replay 形态，形成只读记录。审计目标是检查本设计的三个扩展点是否足够，不提前复制业务代码。

完成自动化定向回归后，在用户已部署的虚拟机中间件上执行一次既有 DeepSearch 短链路：发起一个范围受控的请求，确认至少有已持久化并可见的 Progress、Artifact 事件、终态 observation 与 History Replay。外部搜索或模型依赖若波动，只记录具体故障；不把长时间研究质量、全量浏览器或迁移验收重复纳入本阶段。

## Risks / Trade-offs

- [公共抽象过早] -> 先审计 Master 双工具真实形态；公共接口仅覆盖已知的过程记录、运行中 Artifact 与 Replay，不预设 Report/图片的阶段字段。
- [迁移破坏已验证 Live 顺序] -> 为 Artifact 创建与 Progress 发布建立顺序、幂等和提交后发布测试；迁移后使用短链路真实 DeepSearch 回归。
- [移动具体 Projector 导致展示恢复回归] -> 保持既有 `presentation.kind + schemaVersion` 与 Mapper 语义，增加 DeepSearch 历史事件过滤、未知展示降级和时间线插入测试。
- [目录重整演变为大规模搬迁] -> 仅移动职责不匹配且被公共层直接依赖的对象；单类不建立子包，业务 DTO 仅在协议对象形成一组后才进入 `protocol`。
- [Artifact 两条入口语义漂移] -> 统一复用 `ArtifactRuntimeDescriptor`、Ledger 准入、Registry 和事件 Mapper；普通工具终态收集与 Rich 运行中登记分别测试相同核心事实。
- [真实中间件或外部模型不稳定] -> Live 验证限定为短链路、自动化回归为主要证据，失败时保留日志和环境条件而不阻塞代码层结论。

## Migration Plan

1. 在实现前完成 Master 双工具只读审计并确认本设计未漏掉必要接入形态。
2. 建立公共 Artifact、Progress 与 Replay 扩展点及定向测试，不改数据库结构。
3. 迁移 DeepSearch 协议边界、过程事实、Artifact 创建和 Replay Projector 到对应职责边界，移除重复旁路。
4. 执行 Java/前端定向回归与短链路 Live 验证；确认 Live、History、Artifact 文件访问和 observation 一致。
5. 若出现行为回归，回退本变更提交即可；因不做 schema migration，不需要数据回填或数据库回滚。

## Open Questions

- Master 的 Report 增量正文与图片生成候选进度是否需要未来定义非耐久 Live delta 合同；本阶段只记录审计结论，不提前实现。
- Report / 图片专属执行投影所需字段、Artifact 类型及工作台查询需求由后续各自变更决定。
- Python Artifact Storage YAML 统一配置是已记录的独立一致性事项，不因本阶段改造而自动纳入；仅当短链路验证无法使用既有配置启动时再单独立项处理。
