## ADDED Requirements

### Requirement: 评测用例合同
评测系统 SHALL 以版本化 JSON 用例作为最小执行单元，每条用例 MUST 声明 `schemaVersion`、`caseId`、`suite`、`capability`、`priority`、`status`、`input`、`environment`、`constraints`、`assertions` 和 `tags`。用例加载器 MUST 在运行前校验必填字段、断言类型和引用路径，缺失或非法时拒绝加载并给出明确错误。

#### Scenario: 合法用例加载
- **WHEN** 加载一条字段完整、断言类型已注册、fixture 路径存在的用例
- **THEN** 系统返回规范化用例对象，并在报告中记录其 `caseId`、`suite` 和 `schemaVersion`

#### Scenario: 非法用例拒绝
- **WHEN** 用例缺少 `assertions`、引用了不存在的 fixture 或使用了未注册的断言类型
- **THEN** 系统拒绝执行该用例，标记为 `case-defect`，不得静默跳过或按通过处理

### Requirement: 用例生命周期与已知缺陷容纳
评测系统 MUST 支持 `planned`、`active`、`expected-fail`、`blocked`、`retired` 五种生命周期状态。`expected-fail` 用例 MUST 携带 `issueRef` 和 `expiresAt`，仍然执行并记录结果，但不得阻塞 CI；到期未修复时 MUST 输出告警。`blocked` 用例 MUST 记录缺失条件，且不得计入通过率。

#### Scenario: 未实现能力的 planned 用例
- **WHEN** 某条用例对应的产品能力尚未实现，例如用户级暂停/恢复
- **THEN** 系统默认跳过该用例，在报告中列为 `planned`，不产生失败，也不计入通过率

#### Scenario: 已知缺陷的 expected-fail 用例
- **WHEN** 一条已知缺陷用例仍然失败且未超过 `expiresAt`
- **THEN** 系统记录失败事实和 `issueRef`，但不使套件失败；超过 `expiresAt` 后转为告警

#### Scenario: 外部条件缺失
- **WHEN** 用例依赖的 MySQL、MinIO、Python 工具服务或外部账号不可用
- **THEN** 系统将该用例标记为 `blocked`，列出缺失条件和复现命令，不得用 mock 冒充真实通过

### Requirement: 断言与评分语义
评测系统 SHALL 区分硬契约断言和质量评分。硬契约断言 MUST 覆盖工具调用、步骤预算、Artifact 存在性与字节、字段泄漏、Ledger 事实和 Live/Replay 等价性；任一硬断言失败 MUST 判定该用例失败。质量评分 MUST 使用结构化 rubric，并保留每个维度的分数、理由和证据引用；没有证据引用的评分不得采信。

#### Scenario: 硬契约失败
- **WHEN** 用例要求产出 Artifact，但运行结束后没有登记任何 Artifact
- **THEN** `artifact_exists` 断言失败，该用例判定失败，报告记录缺失的 Artifact 类型和 trace 引用

#### Scenario: 质量分低于阈值
- **WHEN** 答案的 rubric 加权分低于套件配置阈值
- **THEN** 该用例标记为质量不达标，报告列出各维度分数、理由和证据片段，但硬契约断言结果单独保留

#### Scenario: 无证据的 judge 评分
- **WHEN** judge 返回某个维度的分数但没有引用原文证据
- **THEN** 该维度评分视为无效，用例标记为 `case-defect` 或转人工复核，不得直接计为通过

### Requirement: 轨迹与运行事实采集
评测系统 MUST 为每次运行生成 `RunTrace`，至少包含 `runId`、`sessionId`、`requestId`、Live 事件序列、工具调用列表、LLM 调用摘要、Artifact 列表、最终答案、耗时和 token。轨迹事实 MUST 优先从 Ledger、Replay 和 Artifact Content API 读取；日志不得作为断言依据。

#### Scenario: 采集工具轨迹
- **WHEN** 一次 Run 调用了多个工具
- **THEN** `RunTrace` 记录每个工具的 `toolInvocationId`、`toolCallId`、`dispatchOrder`、状态、耗时和参数摘要，顺序与 Ledger 一致

#### Scenario: 日志与 Ledger 不一致
- **WHEN** 日志文本与 Ledger 记录冲突
- **THEN** 评测以 Ledger/Replay 为准，并在报告中记录该不一致作为诊断信息

### Requirement: Live/Replay 与 Artifact 等价校验
评测系统 SHALL 支持 `replay_equals_live`、`artifact_hash_equals`、`preview_kind` 和 `no_field_leak` 断言。端到端用例 MUST 校验 Live 事件与 History Replay 重建结果在调用身份、事件顺序和 Artifact 引用上一致；Artifact 下载字节 MUST 与存储原字节一致；模型可见 observation 和前端投影 MUST NOT 泄漏 `storageKey`、`storageRef`、`chunk_id` 等内部定位信息。

#### Scenario: Live 与 Replay 一致
- **WHEN** 端到端用例完成一次带工具调用的 Run
- **THEN** Live 事件与 Replay 重建结果具有相同的 `toolInvocationId`、`toolCallId`、`dispatchOrder` 和 Artifact 引用顺序

#### Scenario: Artifact 原字节校验
- **WHEN** 用例产出一个 Markdown 或图片 Artifact
- **THEN** 系统校验 metadata、MIME、预览合同和 download 字节 hash 与存储原字节一致

#### Scenario: 内部定位泄漏
- **WHEN** 工具 observation 或前端投影包含 `storageKey`、`storageRef` 或 `chunk_id`
- **THEN** `no_field_leak` 断言失败，用例判定失败并记录泄漏字段和出现位置

### Requirement: 旧 RAG 与实现解耦
评测系统 MUST 通过 `RagCapabilityAdapter` 访问 RAG 能力，至少提供 `LegacyRagAdapter`；未来新版 RAG MUST 通过新增 adapter 接入，不得要求重写用例。RAG 用例 MUST 断言证据、引用支持和资料不足时的拒答行为，不得断言旧检索器内部分数或实现细节。现有旧 RAG 离线评测 SHALL 保留为 `legacy-rag-baseline` 套件。

#### Scenario: 旧 RAG 运行
- **WHEN** 使用 `LegacyRagAdapter` 执行一条检索问答用例
- **THEN** 用例得到证据列表、接地答案和引用结果，并按能力级断言评分，不依赖旧检索器的内部对象结构

#### Scenario: 未来替换 RAG
- **WHEN** 项目接入新版 master 风格 RAG
- **THEN** 只需新增 `MasterRagAdapter`，同一套 `rag` 用例仍可运行和比较

#### Scenario: 资料不足
- **WHEN** 知识库中没有足以回答问题的证据
- **THEN** 用例期望系统明确说明资料不足，不得用公开常识或编造来源补全

### Requirement: 多窗口协作与合同边界
评测实现 MUST 限制在测试域、评测资源、评测文档和项目技能内，不得修改生产代码、共享构建配置或共享运行配置。评测依赖的公共合同 MUST 记录在 `docs/eval-suite-contract.md`；其他窗口修改这些合同 MUST 同步更新该文档。评测用例的增删改由评测窗口负责，其他窗口通过 `issueRef` 或交接记录提出需求。

#### Scenario: 评测窗口提交改动
- **WHEN** 评测窗口新增 harness、用例或报告
- **THEN** 改动只出现在约定目录内，生产模块和共享配置保持不变

#### Scenario: 生产合同变更
- **WHEN** 其他窗口修改了评测依赖的 API、事件字段、Ledger schema 或 Artifact 合同
- **THEN** 该窗口同步更新 `docs/eval-suite-contract.md`，评测窗口据此调整用例或断言

### Requirement: 报告、baseline 与回归
评测系统 SHALL 输出机器可读 JSON 和人读 Markdown 报告，按套件和能力汇总通过率、硬契约违规、质量分、耗时、token、flake rate 和失败分类。`regression` 运行 MUST 与 `baselines/{suite}.json` 比较；active 用例从通过变失败 MUST 判为回归，质量分下降超过阈值 MUST 告警。每次结果 MUST 记录 `gitSha`、模型名、Prompt 版本、suite 版本和环境指纹。

#### Scenario: 回归失败
- **WHEN** 某条 active 用例在上一版 baseline 中通过，本次运行失败
- **THEN** 报告标记为回归，列出失败断言、trace 引用和与 baseline 的差异

#### Scenario: 结果不可比
- **WHEN** 本次运行的模型、Prompt 版本、suite 版本或环境指纹与 baseline 不一致
- **THEN** 报告明确标记结果不可直接比较，不得静默覆盖 baseline

### Requirement: 评测套件自验证
评测系统 MUST 包含 meta-eval：已知好轨迹必须通过断言，已知坏轨迹必须被捕获。坏轨迹至少覆盖删除 Artifact、泄漏内部字段、打乱 Replay 顺序、重复工具调用和答案无引用。断言引擎或 judge 变更 MUST 先通过 `GraderSelfTest`。

#### Scenario: 已知坏轨迹被捕获
- **WHEN** 向断言引擎输入一条故意删除 Artifact 的轨迹
- **THEN** `artifact_exists` 断言失败，meta-eval 判定该断言有效

#### Scenario: 无效断言
- **WHEN** 某条断言无法让任何已知坏轨迹失败
- **THEN** meta-eval 标记该断言无效，要求补充或删除，不得保留为形式检查
