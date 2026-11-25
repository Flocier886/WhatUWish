## Context

本项目已经具备 Ledger、Memory、Artifact、Runtime Event/Replay、Rich Tool、会话文件工作区和受控代码执行等能力，也有一批真实链路测试和旧 RAG 离线检索评测。当前缺口不是“没有测试”，而是缺少一套统一、可持续、可比较的评测基础设施：

- 现有测试分散在单测、Live Test、一次性验收和旧 RAG 评测中，结果格式和判定语义不一致。
- 产品仍在快速演进，暂停/恢复、缓存命中率展示、产物消息 UI、日志中记录的优化点等尚未完成；评测不能等产品完美后再开始。
- 多个窗口会并行修改生产代码，评测必须只依赖稳定合同，避免被内部重构反复打断。
- 旧 RAG 与新版 master 的 RAG 不是同一套实现，评测不能绑定旧检索内部结构。

因此本设计把评测定位为“测量仪器”，而不是“产品验收结论”：项目不完美时，评测应如实暴露低分和已知缺陷，而不是因为项目不完美就无法构建。

## Goals / Non-Goals

**Goals:**

- 建立统一 case schema、fixture 组织、断言引擎、轨迹采集、评分、报告和 baseline。
- 用 `planned / active / expected-fail / blocked / retired` 生命周期容纳未完成能力和已知缺陷。
- 让每条能力用例至少覆盖一个本项目专属不变量：Ledger 事实、Live/Replay 等价、Artifact 原字节、observation 边界或权限边界。
- 通过 adapter 把旧 RAG 评测与新评测框架解耦，未来替换 RAG 不重写用例。
- 提供可在多窗口并行开发中稳定协作的文件边界和合同文档。
- 让评测套件自身可验证：已知好轨迹必须通过，已知坏轨迹必须失败。

**Non-Goals:**

- 不在本变更中修复产品缺陷、补齐暂停/恢复、缓存命中率或前端产物消息设计。
- 不替代单元测试、集成测试和现有 Live Test；评测是它们之上的能力级与产品级验证。
- 不追求一次性覆盖所有公开 benchmark；公开任务集只借题型和构造方法。
- 不建设独立评测 Web 平台或数据库；首版以测试域 runner + JSON/Markdown 报告为主。
- 不修改生产 API、Runtime Event 合同、Ledger schema、Artifact 合同和前端合同。
- 不把旧 RAG 的内部检索实现作为新评测框架的基础。

## Decisions

### 1. 评测只依赖公共合同和测试域

评测 harness 放在 `WhatUWish-app/src/test/java/com/flocier/test/eval/`，用例与 fixture 放在 `WhatUWish-app/src/test/resources/evaluation/`。评测通过以下稳定面观察产品：

- Runtime HTTP API、SSE 事件名与字段。
- Ledger 查询结果与 Replay 投影。
- Artifact metadata、preview 合同和 download 字节。
- 工具名、工具参数合同和模型可见 observation。
- 配置文件中的模型、服务地址和开关。

评测不直接读取生产内部可变字段，不依赖日志文本，不依赖前端实现细节。需要额外观测点时，优先使用现有公共 API；确需测试钩子时，放在 test profile 或测试专用配置中。

### 2. 分层评测

| 层 | 名称 | 是否真实模型 | 主要目的 |
|---|---|---|---|
| E0 | 静态契约 | 否 | 工具 schema、Prompt 预算、禁止字段、Artifact 预览版本 |
| E1 | 确定性组件 | 否或 mock | RAG 检索、记忆预算、压缩摘要、Artifact 注册、参数校验 |
| E2 | 单轮真实 Agent | 是 | 工具选择、observation、答案、Ledger 事实 |
| E3 | 多轮会话 | 是 | 跨 Run 记忆、压缩保留、工作区复用、Artifact 跨 Run 引用 |
| E4 | 端到端产品 | 是 | 上传→分析→执行→产物→SSE→Replay→下载 |
| E5 | 故障与对抗 | 是或注入 | 超时、降级、非法参数、文档注入、越权 |
| E6 | 回归稳定性 | 是 | 重复运行、baseline 对比、flake rate、成本 |

`smoke` 套件是 E0/E2/E4 的最小子集；`capability` 套件按能力分桶；`regression` 套件跑 baseline 对比。

### 3. 统一 case schema 与生命周期

每条用例是独立 JSON，建议字段：

```json
{
  "schemaVersion": 1,
  "caseId": "smoke.artifact.csv-analysis",
  "suite": "smoke",
  "capability": "artifact-delivery",
  "priority": "P0",
  "status": "active",
  "owner": "eval",
  "issueRef": null,
  "input": {
    "messages": ["分析这份 CSV 并给出结论"],
    "attachments": ["fixtures/csv/sales.csv"],
    "workspaceSeed": []
  },
  "environment": {
    "profile": "local",
    "requires": ["mysql", "minio", "python-tools"],
    "model": "default"
  },
  "constraints": {
    "allowedTools": ["workspace_*", "bash", "code_execution"],
    "forbiddenTools": ["artifact_read"],
    "maxSteps": 12,
    "maxToolCalls": 20,
    "maxLatencyMs": 180000
  },
  "assertions": [
    {"type": "tool_called", "name": "code_execution", "min": 1},
    {"type": "artifact_exists", "mime": "image/png"},
    {"type": "replay_equals_live"},
    {"type": "no_field_leak", "fields": ["storageKey", "storageRef"]}
  ],
  "rubric": {"id": "artifact.csv-analysis.v1", "threshold": 0.8},
  "repeat": 1,
  "tags": ["smoke", "artifact"]
}
```

生命周期语义：

- `planned`：功能尚未实现或合同未稳定，默认跳过；功能落地后改为 `active`。
- `active`：正常参与评分，硬断言失败会使套件失败。
- `expected-fail`：已知缺陷，仍然运行并记录，但不阻塞 CI；必须带 `issueRef` 和 `expiresAt`。
- `blocked`：外部条件缺失（账号、额度、网络、服务），报告中标为阻塞，不计为通过。
- `retired`：用例过期或被替代，保留历史记录但不再运行。

关键原则：不把当前错误行为写成 gold。能断言用户意图时断言意图；暂时做不到时用 `planned` 或 `expected-fail` 记录，而不是把缺陷固化成正确答案。

### 4. 断言引擎：硬契约与质量分分离

硬断言用于可确定判定的合同，失败即失败：

- `tool_called` / `tool_not_called` / `tool_order`
- `max_redundant_calls` / `max_steps`
- `artifact_exists` / `artifact_hash_equals` / `preview_kind`
- `no_field_leak`
- `ledger_fact_complete`
- `replay_equals_live`
- `answer_contains_all`
- `answer_cites_sources`

质量评分用于非确定性输出：

- rubric 按维度拆分，每维 0–1 分并带权重。
- judge 必须返回结构化 JSON，包含每维分数、理由和引用原文片段。
- 没有证据片段的评分不采信；P0 用例由人工抽检。
- 质量分不直接让套件失败，除非低于该套件配置的阈值。

### 5. 轨迹与事实采集

每次运行生成 `RunTrace`：

- `runId`、`sessionId`、`requestId`、`traceId`
- Live 事件序列与最终投影
- 工具调用列表（工具名、参数摘要、状态、耗时、`toolInvocationId`、`toolCallId`、`dispatchOrder`）
- LLM 调用列表（模型、token、耗时、可见 observation 摘要）
- Artifact 列表（ID、MIME、大小、hash、预览合同、下载状态）
- 最终答案与用户可见消息

采集来源优先级：Ledger/Replay API > Runtime Event API > Artifact Content API。日志只用于诊断，不作为断言依据。

### 6. 双 runner，共享 case 与断言

- `InProcessEvalRunner`：面向 E0/E1，复用 Spring 测试上下文，不启 HTTP，适合快速反馈。
- `RuntimeHttpEvalRunner`：面向 E2–E4，连接已启动的 Java 应用和 Python 工具服务，使用真实 SSE、Replay 和下载接口。
- 两者共享 `EvalCaseLoader`、`EvalAssertionEngine`、`EvalTraceCollector`、`EvalReportWriter`。

不新建独立 Maven 模块，首版放在 `WhatUWish-app` 测试域，避免与生产模块依赖纠缠；当用例规模或运行隔离需要时再抽取。

### 6.1 评测代码位置与真实性

代码放在 `src/test` 不等于“只测 mock”，放在独立目录也不等于“测真实运行项目”。决定真实性的是 runner 和运行环境，不是目录名。

- `InProcessEvalRunner` 只用于 E0/E1，可以不依赖外部服务，这是快速反馈层。
- `RuntimeHttpEvalRunner` 必须连接真实运行的 Java 应用（默认 `8091`）、真实 MySQL/Redis/MinIO、真实 Python 工具服务和真实模型端点，通过真实 HTTP、SSE、Replay 和 Artifact 下载接口取证。
- 首版把 runner 放在 `WhatUWish-app/src/test` 是为了复用 Maven 和测试资源，不改变其黑盒性质。
- 当需要跑 staging/部署环境、与 Node/Python 工具共享，或需要独立发布评测 CLI 时，把黑盒 runner 抽取到 `eval/` 或 `WhatUWish-eval`，case schema、fixture 和断言语义保持不变。

master 的先例不是 Java `src/test`，而是与能力同目录：`BrowserSkill/evals/browser` 用 Node 跑真实 CLI/daemon/extension，`cute-tool/cute_tool/tool/mrag/eval` 用 Python 跑真实 Qdrant 与模型，`runtime/skills/answer-me-with-html/bench` 用脚本跑产物基准。它们都验证真实运行链路，只是按能力选择了不同语言和目录。本项目首版选择测试域是工程折中，不是能力边界。

### 7. 旧 RAG 用 adapter 隔离

定义能力级接口：

```java
interface RagCapabilityAdapter {
    List<Evidence> retrieve(String query, int topK, String knowledgeTag);
    GroundedAnswer answer(String question, List<Evidence> evidence);
}
```

- `LegacyRagAdapter`：包装当前旧 RAG 检索与 `rag_retrieval_tool`。
- `MasterRagAdapter`：未来接新版 master 风格 RAG，同一套用例不重写。
- 用例断言证据 ID、引用支持、资料不足时的拒答行为，不断言内部向量分数或旧检索器实现。
- 现有 `RagRetrievalEvaluator`、`RagRetrievalOfflineEvaluationTest` 和样例保留为 `legacy-rag-baseline` 套件，仅复用其指标计算，不作为新框架架构基础。

### 8. Baseline、回归与 flake

- `baselines/{suite}.json` 记录每个 active 用例的状态、质量分、耗时、token 和环境指纹。
- 回归规则：active 用例从通过变失败为硬失败；质量分下降超过阈值告警；重复运行结果不一致记为 flake。
- `expected-fail` 单独统计，不混入通过率；到期未修复时输出告警。
- 所有结果记录 `gitSha`、模型名、Prompt 版本、suite 版本和环境指纹，保证可比性。

### 9. 评测套件自验证

为避免“评测集本身很简陋”，首版就加入 meta-eval：

- `known-good` 轨迹必须通过断言。
- `known-bad` 轨迹必须被断言捕获，包括：删掉 Artifact、泄漏 `storageKey`、打乱 Replay 顺序、重复工具调用、答案无引用。
- 断言引擎和 judge 的变更必须先通过 `GraderSelfTest`。
- 如果一套断言无法让任何已知坏轨迹失败，该断言视为无效。

### 10. 多窗口协作边界

评测窗口只修改以下范围：

- `WhatUWish-app/src/test/java/com/flocier/test/eval/**`
- `WhatUWish-app/src/test/resources/evaluation/**`
- `openspec/changes/add-agent-evaluation-suite/**`
- `docs/eval-suite-contract.md`、`docs/eval-known-issues.md`
- `.codex/skills/agent-eval-suite/**`

其他窗口修改生产代码时，不直接编辑评测用例；由评测窗口把缺陷或新能力转成 case。若其他窗口改动了评测依赖的公共合同，必须同步更新 `docs/eval-suite-contract.md`，并在交接中注明。评测窗口不修改 `pom.xml`、`application-*.yml` 等共享配置，除非先在契约文档登记并与其他窗口协调。

### 11. 报告格式

- JSON：每条 case 一条记录，包含状态、断言结果、质量分、指标、trace 引用、环境指纹和失败分类。
- Markdown：套件汇总、按能力分桶、失败明细、成本与耗时、flake 列表。
- 输出目录：`target/eval-reports/{timestamp}/`。
- 失败分类：`product-defect`、`contract-drift`、`environment-missing`、`model-variance`、`case-defect`。

### 12. 环境预检与失败语义

运行前检查 MySQL、Redis、MinIO、Python 工具服务和模型端点。缺失时：

- 该用例标记 `blocked`，不计为通过。
- 报告中明确列出缺失条件和复现命令。
- 不允许用 mock 冒充真实链路通过。

## Risks / Trade-offs

- 模型非确定性导致 flake → 固定 temperature、重复 N 次、记录 flake rate；关键合同用确定性断言。
- 真实模型跑批成本高 → smoke 用便宜模型，capability/release 用目标模型；按套件分层运行。
- 公共合同漂移 → 契约文档 + JSON Schema 校验 + 编译期/加载期快速失败。
- gold 质量不足 → P0 双人审核，rubric 必须引用证据；定期抽样复核。
- 旧 RAG 与新 RAG 差异 → adapter 隔离，用例只断言能力结果；旧套件单独标记 legacy。
- 多窗口冲突 → 明确文件所有权，评测只新增文件，不碰生产代码和共享配置。
- 评测过拟合 → 保留 hold-out 用例，定期轮换变体，不以调 Prompt 的方式针对单题优化。
- 运行时间过长 → 套件分级，smoke 控制在分钟级，完整回归放到夜间或发布前。

## Migration Plan

1. 建立 harness 骨架、case schema、loader、断言引擎和报告写入。
2. 迁移旧 RAG 评测为 `legacy-rag-baseline`，验证 E1 通路。
3. 建立 20–30 题 `smoke`，覆盖上传、读取、工具调用、Artifact、SSE、Replay。
4. 增加 `deepsearch`、`memory`、`compaction`、`artifact` 能力套件。
5. 增加 `robustness` 故障注入与对抗用例。
6. 接入 rubric judge、baseline、flake 统计和 master 对照。
7. 补齐 `docs/eval-suite-contract.md`、`docs/eval-known-issues.md` 和项目技能。

回滚策略：评测代码和资源全部位于测试域和文档域，删除或停用不影响生产构建；已登记 baseline 保留历史版本。

## Open Questions

- judge 使用哪个模型、预算上限和超时策略，需要在首轮真实跑批后确定。
- 前端视觉类用例做到 DOM/合同级还是引入截图人工复核，需要结合 `browser` 插件试用结果确定。
- 评测 trace 首版落文件还是复用 Ledger 查询，需要根据数据量和隐私边界决定。
- CI 的 smoke 运行时长上限和触发条件，需要结合真实模型延迟确定。
