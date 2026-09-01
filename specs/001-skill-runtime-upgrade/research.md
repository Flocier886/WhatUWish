# Research: Skill Runtime Upgrade

## Decision 1: Skill 升级为正式 Capability Unit，而不是继续作为 prompt 包装

**Decision**: skill runtime 以 `SkillPackage -> SkillDefinition -> SkillExecution -> SkillResult -> SkillFactProjection` 为主链路，所有 skill 必须有身份、版本、场景、输入、输出、约束、动作摘要和结果协议。

**Rationale**: 项目宪章要求 structured fact first、protocol before convenience。现有基础层已经具备目录扫描、解析、注册、基础执行入口，但还不足以承载脚本化、社区导入和 agent 完整作用。正式 capability unit 可以让 skill 在发现、执行、治理、回放、记忆提取中拥有一致语义。

**Alternatives considered**:

- 继续只用 `SKILL.md` + prompt 注入：容易上下文污染，无法可靠沉淀事实。
- 每个 skill 都硬编码成 Java tool：短期简单，但社区接入和脚本型 skill 维护成本过高。
- 将 skill 作为独立旁路执行平台：会割裂 tool、ledger、memory、replay 主体系。

## Decision 2: 脚本化采用受控 Script Action，而不是任意脚本执行

**Decision**: skill 可以声明 `script actions`，每个 action 包含名称、路径、runtime、参数 schema、timeout、artifact policy、依赖说明和治理策略。agent 只能执行已注册、已校验、已启用的 action。

**Rationale**: 用户明确要求支持脚本化，隔壁 `ai-agent-master` 已有 `script_runner_tool`、`scripts.yaml`、`ScriptRunnerToolRequest/Response` 的成熟边界。本项目应吸收该模式，但结合当前 tool result、ledger facts、artifact refs 协议，避免让脚本绕开主链路。

**Alternatives considered**:

- 直接让 LLM 调用 shell/python 命令：安全边界不可控，无法满足路径和权限治理。
- 把脚本当作普通 file tool 参数传递：缺少 action 级别身份、timeout、产物和错误语义。
- 只支持 Java 内置 action：会阻断社区 skill 生态中常见的 Python/Node 脚本包。

## Decision 3: 社区 Skill 通过兼容性报告进入系统

**Decision**: 社区 skill 包导入时必须生成 `CompatibilityReport`，结果为 `compatible`、`adaptable` 或 `rejected`。报告必须列出缺失字段、未支持动作、依赖缺口、风险项、建议适配方式和最终可用能力摘要。

**Rationale**: 社区包格式不可能完全一致。兼容性报告可以在不牺牲治理的前提下复用外部能力，并为后续自动适配、人工修复、测试 fixture 建立标准入口。

**Alternatives considered**:

- 只接受本项目原生格式：安全但生态价值不足。
- 自动接受所有社区包：风险动作、依赖缺口和 prompt 污染不可控。
- 为每个社区来源写独立适配逻辑：容易产生一次性补丁，违反 controlled evolution。

## Decision 4: Skill 在 Agent 中以高阶能力参与选择，但执行仍复用 Tool 体系

**Decision**: agent 主链路将 skill 作为候选高阶能力暴露，能力描述包含场景、约束、输入摘要、输出摘要和 action 摘要。实际执行仍通过 `skill_tool`、`skill_execute_tool`、script action adapter 和 scoped tool collection 进入统一 tool runner。

**Rationale**: 这样 agent 能在语义层选择 skill，而不是只看到原子工具；同时所有执行仍能被 tool ledger、artifact、memory、replay 消费。

**Alternatives considered**:

- 只在工具列表里放 `skill_execute_tool`：agent 难以理解 skill 与普通工具的差异。
- 让 skill 自己直接驱动 LLM 和工具：主链路观测、恢复和 ledger 语义会分裂。
- 增加全新的 agent 类型专门执行 skill：当前阶段过重，优先扩展现有 ReAct/Workflow 接入点。

## Decision 5: 结果沉淀使用 ToolResultPayload + SkillResult 双层协议

**Decision**: script action 和 skill execution 均返回 typed output。脚本输出先归一为 `ScriptActionResult`，再由 skill execution 汇总为 `SkillResult`，最终通过现有 `ToolResultPayload/ToolExecutionResult` 携带 `llmObservation`、`structuredOutput`、`ledgerFacts`、`artifactRefs`。

**Rationale**: 当前项目已经完成 tool-owned observation 和 ledger facts 方向的演进。继续使用该协议可以让 skill 与普通工具共享回放、调试、记忆提取能力。

**Alternatives considered**:

- 只返回 stdout/stderr：agent 能读但系统难以消费。
- 只保存最终自然语言回答：无法追踪 action、产物和失败恢复。
- 为 skill 另建完全独立 ledger：长期可能需要，但当前会引入重复事实链路。

## Decision 6: 长文档与 references 按需读取，默认发现只返回摘要

**Decision**: skill discovery 不默认注入完整 `SKILL.md`、references 或 assets。`skill_tool` 默认返回摘要、标签、场景、约束、action summary 和 prompt template keys；详细内容必须显式请求或按相关性读取。

**Rationale**: 宪章要求 prompt/context governance。社区 skill 常包含很长说明、资料库和资产，默认全量注入会污染上下文、拉高 token 成本，并干扰 agent 选择。

**Alternatives considered**:

- discovery 全量返回：实现简单但不可扩展。
- 完全不让 agent 读取详细内容：会降低复杂 skill 的正确使用率。
- 只保留纯结构化字段，不保留原文：会损失社区 skill 的可解释使用说明。

## Decision 7: 兼容 ai-agent-master 的 scripts.yaml 思路，但本项目统一到 skill action 合同

**Decision**: 支持识别 `skill.yaml` 内嵌 scripts 和社区常见 `scripts.yaml` 形式，最终归一为本项目 `SkillAction` 模型。`ai-agent-master` 作为目标行为参考，不直接成为本项目的唯一格式来源。

**Rationale**: 现有项目已使用 `skill.yaml`；隔壁项目已有 `scripts.yaml` 和脚本执行工具。兼容二者可以降低迁移成本，同时保持本项目协议统一。

**Alternatives considered**:

- 只采用 `scripts.yaml`：会打断当前已有 `skill.yaml` 格式。
- 只采用当前 `skill.yaml`：不利于社区和隔壁项目迁移。
- 同时保留多套运行模型：会让 agent 和 ledger 消费复杂化。

## Decision 8: 验证优先覆盖协议与主链路，不依赖外部网络

**Decision**: 首轮验证以本地 fixture、离线社区风格包、Python tool service smoke、Maven/JUnit 集成测试为主。需要外部网络、凭证或第三方服务的 community skill 只能进入 compatibility report 的 dependency gap，不作为必过 happy path。

**Rationale**: 当前网络受限且社区 skill 依赖差异大。协议和治理正确性优先于连接真实外部生态。

**Alternatives considered**:

- 直接拉取真实社区仓库做验收：不稳定，受网络和授权影响。
- 完全跳过社区验收：无法证明本次升级的核心目标。
- 只做单元测试：无法覆盖 agent 选择、script action、artifact、ledger 的端到端语义。
