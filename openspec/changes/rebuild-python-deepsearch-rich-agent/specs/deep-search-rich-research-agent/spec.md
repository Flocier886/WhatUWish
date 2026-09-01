## ADDED Requirements

### Requirement: 独立的 Python DeepSearch Rich Tool API

系统 MUST 通过 Python 提供独立于通用工具执行协议的 DeepSearch Rich Tool SSE API。该 API MUST 接收版本化的研究请求并输出版本化的领域事件和最终领域结果；其公开请求、事件、结果和 artifact 描述不得依赖 Java Tool、Ledger、Replay 或前端对象。

#### Scenario: 非 Java 调用方独立调用研究 API

- **WHEN** 任意客户端提交包含有效主题和预算的 DeepSearch 请求
- **THEN** Python 可在没有 `ToolExecuteRequest`、`ToolContext`、Java 进程或 Java 数据库的条件下启动研究工作流
- **AND** 客户端获得带 `schemaVersion`、`eventId`、`executionId`、`sequence`、阶段和状态的 SSE 领域事件

#### Scenario: 调用方提供不透明关联标识

- **WHEN** 调用方在请求中提供 `executionId`
- **THEN** Python 在本次事件和最终结果中原样回显该值以便调用方关联
- **AND** Python 不得把该值解释为 Java Tool Invocation、前端会话、数据库主键或授权依据

### Requirement: 受约束且高质量的研究工作流

系统 MUST 以受预算、状态和结构化 schema 约束的 Python 工作流执行 DeepSearch。工作流 MUST 将计划、来源筛选、证据核验、覆盖审查和证据包整理视为职责不同的阶段，并通过阶段专属 prompt 与 Python 验证共同保证研究质量。

每个 LLM 节点的 Prompt MUST 是该节点可单独审查的业务实现，而不是泛化短提示词。Prompt MUST 定义节点边界、输入字段语义、研究方法、质量门槛、典型反例、严格输出契约和提交前自检；工作流和 schema 只能补充硬约束，不得取代 Prompt 对研究判断方法的定义。

#### Scenario: 研究阶段按有限顺序执行

- **WHEN** 请求通过预算和参数校验
- **THEN** Python 只执行一次 Planner，并按初始检索/筛选、核验、覆盖审查和缺口驱动的有限补查顺序执行
- **AND** 模型不能自行创建网络请求、URL、artifact、无限循环或突破服务端预算

#### Scenario: schema 合法但研究方法不合格

- **WHEN** Source triage、Grounding 或 Coverage 返回可通过 JSON schema 的结果，但其内容仅盲从搜索排名、引用未抓取来源、删除限定语、跨来源拼接主张或无缺口地请求补查
- **THEN** Python 的阶段验证必须拒绝、收紧或将其标记为受控限制
- **AND** 测试不得只断言 JSON 可解析，而必须验证该节点对应的 Prompt 方法规则和质量门槛生效

#### Scenario: 证据无法在抓取正文中定位

- **WHEN** Grounding 阶段产生的摘录无法在对应已抓取正文中定位
- **THEN** 该摘录和基于该摘录的主张不得进入研究证据包
- **AND** 工作流在限制或阶段摘要中保留受控的证据不足事实，而不补充猜测

#### Scenario: 研究深度定义质量优先的多轮上限

- **WHEN** 请求的 `researchDepth` 分别为 `quick`、`standard` 或 `deep`
- **THEN** Python 分别将最大研究轮数限制为 1、2 或 3，并同步使用对应服务端预算、研究维度、来源策略和证据质量门槛
- **AND** 调用方提供的 `maxIterations`、搜索或抓取预算只能收紧相应档位，不能突破该档位的最大轮数或预算

#### Scenario: 覆盖审查要求补充研究

- **WHEN** 非最终轮的 Coverage 识别出明确问题缺口且仍有预算
- **THEN** 工作流只能依据该 Coverage 产生的、尚未关闭的 `gapId` 执行下一轮补充检索
- **AND** `gapId` 必须关联未覆盖问题、冲突、时效、来源类型或可定位性缺口，并提供非重复查询的补查理由

#### Scenario: 深度研究进入第三轮

- **WHEN** `researchDepth` 为 `deep`，且第一、第二轮 Coverage 都存在已验证的关键缺口、后续预算和有效 `gapId`
- **THEN** Python 可以进入第三轮，以第二轮缺口派生查询、筛选来源、核验证据并再次执行 Coverage
- **AND** 不得重新执行 Planner 或重复第一轮初始查询

#### Scenario: 证据充分时提前收束

- **WHEN** 任一非最终轮 Coverage 判定所有高优先级研究问题已有足够、可定位且互补的证据
- **THEN** 工作流在该轮后直接生成研究证据包并结束
- **AND** 不得为了耗尽深度档位轮数而继续搜索

#### Scenario: 最终轮保留限制但不得继续循环

- **WHEN** 当前轮已经达到 `quick`、`standard` 或 `deep` 对应的最大研究轮数，Coverage 仍发现未关闭缺口
- **THEN** Python 将每个缺口的影响、所需证据和停止原因写入最终限制与研究证据包
- **AND** 工作流不得发起下一轮搜索、抓取或 LLM 研究节点

#### Scenario: 无效或重复缺口补查被拒绝

- **WHEN** 后续查询不引用上一轮有效 `gapId`、只以“信息不足”为理由、重复初始/既有查询，或依赖已拒绝来源
- **THEN** Python 拒绝该补查，并将对应问题作为受控限制保留
- **AND** 该拒绝不得消耗新的研究反馈轮次

### Requirement: 可实时消费且安全的研究阶段事件

系统 MUST 在研究进行中按实际发生顺序发送产品级阶段事件。事件 MUST 在相关节点完成后生成，且不得包含完整网页正文、原始 prompt、原始模型响应、token 明细、密钥、认证头、绝对存储路径或内部栈。

#### Scenario: 阶段事件先于最终结果发送

- **WHEN** DeepSearch 完成研究计划并开始第一轮检索
- **THEN** 客户端先收到 `research_started`、`plan_completed` 和 `iteration_started` 等事件
- **AND** `result` 事件只能在工作流达到成功、部分成功、失败或取消终态后发送

#### Scenario: 事件可排序和去重

- **WHEN** 单次研究执行产生多个阶段事件
- **THEN** 每个事件拥有唯一 `eventId` 和单调递增 `sequence`
- **AND** 调用方可仅依据 `executionId`、`eventId` 和 `sequence` 恢复该次执行的事件顺序

### Requirement: 研究证据包 artifact

系统 MUST 在存在可记录研究事实时生成 `research_evidence_package` artifact。Python MUST 在文件原子发布、大小/MIME/hash 计算完成后，才发送 `artifact_created` 事件和对应 descriptor。

#### Scenario: artifact 在研究尚未结束时产生

- **WHEN** 工作流已保存完整的研究证据包，但还需要发送最终结果或完成收尾
- **THEN** 客户端可先收到带 artifact descriptor 的 `artifact_created` 事件
- **AND** descriptor 包含通用 artifact 元数据，不包含 Java `toolInvocationId`、前端权限结论或本地绝对路径

#### Scenario: artifact 保存失败

- **WHEN** 研究事实已形成但 artifact 无法原子保存
- **THEN** Python 不得发送虚假的 `artifact_created` 事件、artifactId 或 storageKey
- **AND** Python 返回受控的 artifact 保存失败终态或在存在其他已验证事实时返回带限制的部分成功结果

### Requirement: 可取消的流式研究执行

系统 MUST 在 SSE 客户端断开或调用方取消时，以取消令牌停止尚未开始的 LLM、网络和文件副作用。已经原子发布的 artifact 可以保留，但工作流 MUST 发出一致的取消终态或由连接关闭时可恢复的最终状态表示。

#### Scenario: 客户端在覆盖审查前断开

- **WHEN** Python 检测到 SSE 客户端断开，且后续节点尚未发起新的网络或 LLM 调用
- **THEN** 取消令牌阻止该后续副作用开始
- **AND** 已产生的内存事件、已完成的 artifact 和取消原因保持一致，不伪造完成结果

### Requirement: 旧同步入口仅作迁移兼容

系统 MUST 只维护一份 DeepSearch 研究核心。Java Rich Tool 接入完成前，旧同步工具包装可以临时存在，但不得拥有独立工作流、prompt、artifact 写入或事件逻辑；完成 Java 切换后必须删除旧入口和注册。

#### Scenario: Rich API 与旧包装处理相同研究输入

- **WHEN** Rich API 与临时旧包装对相同的确定性测试输入执行研究
- **THEN** 两者使用同一个研究工作流并产生同等的研究事实和 artifact 内容
- **AND** 旧包装只负责最终响应格式转换，不得成为第二条可演进的 Rich Tool 实现
