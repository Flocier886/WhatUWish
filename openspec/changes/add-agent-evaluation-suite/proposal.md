## Why

项目已经跨过 Ledger、Memory、Artifact、Rich Tool、会话文件工作区、受控代码执行等多个阶段，但当前验证仍以定向单测和一次性真实验收为主，缺少可持续、可比较、可回放的评测基线。产品仍在快速演进，已有缺陷、未完成能力和新功能会长期并行出现；因此需要一套不依赖“项目已经完美”的评测基础设施，把当前行为、已知缺陷和未完成能力分别纳入可追踪状态，支撑多窗口并行开发和后续上线决策。

## What Changes

- 新增项目内评测基础设施 `agent-evaluation`：统一用例 schema、fixture、断言引擎、轨迹采集、评分、报告和 baseline。
- 评测按能力分层：静态契约、确定性组件、单轮真实 Agent、多轮会话、端到端产品、故障对抗、回归稳定性。
- 轨迹与事实从 Ledger、Replay、Artifact Ledger、Content API 和 Runtime Event 读取，断言覆盖工具选择、observation 可决策性、Live/Replay 等价、Artifact 原字节和字段泄漏边界。
- 引入用例生命周期 `planned / active / expected-fail / blocked / retired` 与 known-issue 登记，容纳未完成能力和已知缺陷，不把当前错误行为写成 gold。
- 旧 RAG 评测保留为 legacy baseline；新评测通过 adapter 与检索实现解耦，未来替换 RAG 时不重写用例。
- 定义评测契约文档和跨窗口协作边界。评测代码只落在测试域、评测资源、评测文档和项目技能内，不修改生产代码。
- 提供 `smoke`、`capability`、`regression` 三类运行入口，以及机器可读 JSON 和人读 Markdown 报告。

## Capabilities

### New Capabilities

- `agent-evaluation`: 评测用例合同、断言与评分语义、轨迹与回放采集、用例生命周期、baseline 回归、报告格式和多窗口协作边界。

### Modified Capabilities

无。本变更不修改现有生产能力的 spec 级行为。

## Impact

- 测试域新增评测 harness；测试资源新增 suites、fixtures 和 baselines；文档新增评测契约与 known-issues；新增项目技能 `.codex/skills/agent-eval-suite/`。
- 不改变生产 API、Runtime Event 合同、Ledger schema、Artifact 预览/下载合同和前端展示合同。
- 依赖真实 MySQL、Redis、MinIO、Python 工具服务和模型配置的用例，按环境能力标记为 `active` 或 `blocked`；外部条件不满足不得计为通过。
- 现有 `RagRetrievalEvaluator`、`RagRetrievalOfflineEvaluationTest` 及其样例保留并适配为 legacy 套件，不作为新评测框架的架构基础。
- 评测运行只读取产品公共合同和运行事实，不直接依赖易变的内部实现细节；其他窗口修改被评测合同覆盖的接口时必须同步更新契约文档。
