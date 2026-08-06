# Rich Tool Runtime 阶段提交与后续交接

> **当前权威状态：2026-08-06，准备提交。**
>
> 本文记录当前分支相对 `dd3e026` 的整个未提交大阶段，不是仅记录最后的
> `harden-artifact-runtime-closure` 收尾变更。新 Codex 窗口应先读本文，再按需要阅读
> `docs/deepsearch-rich-python-stage-handoff.md`、
> `docs/frontend-ledger-output-handoff.md` 与
> `docs/ledger-artifact-follow-up.md` 的细节。

## 本次大阶段的产品落点

本阶段将项目的首个垂直能力落为“**调研与报告交付助手**”：用户提交一个有边界的调研任务，
Agent 调用 `deep_search_tool`，用户能看到受控的调研过程、来源处理、最终结论和真实研究产物，
并可以从同一 session 的历史记录中回放该 Run。

它不是通用聊天日志的堆叠，也不是把 Python 返回 JSON 或数据库字段直接暴露给前端。正式链路为：

```text
用户任务
  -> Java ReAct / deep_search_tool 专属调用
  -> Python DeepSearch 研究工作流与阶段 SSE
  -> Java 先持久化运行事实与 Artifact，再发布 Runtime Event
  -> Live SSE / History Replay 的同一受控展示投影
  -> 前端按 presentation 契约展示过程、结果和 Artifact 引用
```

## 已完成内容

### 1. Python DeepSearch 成为独立 Rich Tool

- 新增独立入口 `POST /api/v1/rich-tools/deep-search/stream`，与普通
  `/api/v1/tools/execute` 协议分离；使用 `progress`、`artifact`、`result`、`error` SSE
  事件，并拥有单调 `sequence`、稳定 `eventId`、协议版本和协作式取消语义。
- DeepSearch 内部完成研究计划、有限多轮检索、来源筛选、安全抓取、可定位证据、覆盖审查、
  缺口驱动补查与研究型 Markdown / evidence package Artifact 的编排。`quick`、`standard`、
  `deep` 分别最多执行 1、2、3 轮，后续轮次只能处理上一轮尚未关闭的 `gapId`。
- `web_search` 使用真实 Provider；`web_fetch` 补齐公开 HTTP(S) 限制、重定向/DNS/IP SSRF
  校验、MIME 与响应字节预算。抓取后的完整正文保存在真实 Artifact 中，首次 observation
  只保留决策所需摘要和读取指引。
- Python 配置与凭证边界正式化：搜索 Provider、Research LLM、检索/抓取预算在 Python 本地
  YAML 或环境变量中维护，不能经 Java 请求、工具结果、SSE、账本或日志泄露。

### 2. Java 侧专属 Rich Tool 持久化与调用链

- `deep_search_tool` 不再塞入通用 `PythonToolAdapter` 的阶段逻辑；Java 专属调用层负责
  消费 Python SSE、校验协议、生成受控终态 observation，并写入既有通用 Tool Invocation
  Ledger。
- 新增 `runtime_event_ledger`：所有 Rich Tool 通用、追加式的过程事实账本。它按
  `tool_invocation_id + sequence_no` 和上游事件标识保证顺序与幂等，并保存版本化、限长、
  受控的展示 payload，而不是网页正文、Prompt、原始模型响应或 Python 原始 SSE。
- 新增 `deep_search_execution`：与一个通用 Tool Invocation 一对一，保存 DeepSearch 特有的
  查询、深度、当前/终态状态、受控摘要、报告 Artifact、最后消费位置、错误和乐观锁版本。它不
  使用 `stages_json` 充当动态事实权威来源。
- 运行事实采用“**先事务持久化，再 SSE 发布**”规则。重复上游事件不重发；发布异常不会回滚已
  提交事实；失败时不会将未提交过程伪装成成功。
- 本次数据库脚本为 `docs/sql/deepsearch-runtime-event-ledger.sql`。项目尚无统一迁移框架，
  部署本版本前必须先执行该脚本。

### 3. ReAct observation 与持久化结果职责收口

- `ToolExecutionResult`、Python 工具适配与 Tool Invocation Ledger 不再以混杂的 raw payload
  作为主协作数据。LLM observation 保持对下一步决策有价值的受限摘要、来源/证据统计、限制和
  Artifact 读取指引。
- 单次 ReAct 的每个工具调用都拥有独立 Tool Invocation 和 observation；它们在历史记录中按
  调用关联，不会以一个全局 `lastObservation` 覆盖其他工具的事实。
- `response_payload_json` 继续是工具终态的受控结构结果，不承担 Rich Tool 的逐阶段历史；逐阶段
  事实属于 `runtime_event_ledger`，DeepSearch 的一对一终态投影属于 `deep_search_execution`。

### 4. Runtime Event、Replay 与前端过程展示闭环

- 新增 `TOOL_PROGRESS`，对已落库的 Rich Progress 使用不可变的
  `runtime_event_id` 作为 Live SSE 与 History Replay 的共同事件身份。普通 Run、LLM、Tool
  Result 和 Artifact 事件保持既有身份策略。
- History Replay 从持久化事实重建受控展示投影，不透传 `payload_json`。同一 Tool Invocation
  的 Progress 会按调用内顺序插入其终态 Tool Result 前；孤立但已提交的事实仍保留，并标记
  `dataIncomplete`。
- DeepSearch 使用首批六类版本化展示契约：搜索候选、选源、抓取、证据、Artifact 过程关联和
  完成摘要。前端按 `presentationKind + presentationSchemaVersion` 渲染，不根据工具名或
  动态 JSON 猜测；未知版本/字段必须受控降级，不能输出原始 JSON。
- 正式 `ARTIFACT_CREATED` 是唯一主要产物卡片；`deep_search.artifact.v1` 只是过程状态，并以
  同一 `artifactId` 折叠，避免重复显示同一文件。
- 前端已支持 Live SSE 与 Replay 复用同一状态模型。非主动 SSE 断开时会读取单 Run Replay，
  原子回补已提交事实；若 Run 尚未终态，只提示连接已断开且已回补，不伪造“仍在实时订阅”。

### 5. Artifact 闭环和用户展示安全收口

- 删除 Java 通过 Python `artifact_read` 读取正文、试图承担用户预览的半成品路径。当前 Java
  只解析真实 Artifact 的内部引用；用户预览/下载必须由后续独立文件服务提供。
- Artifact 只接受工具显式声明、具有完整业务元数据和稳定存储引用的 descriptor。普通 LLM 文本、
  搜索候选、普通 observation、`artifact_read` 读取结果不能伪装成 Artifact。
- DeepSearch 的 `artifact_created` 同时进入其专属执行投影、通用运行事实、Artifact Ledger 和
  当前 Run 的 Artifact registry。registry 只负责本 Run 内最终交付候选，并不替代账本。
- 最终交付统一只从 `visibility=visible && artifactRole=output` 的有效 Artifact 中选择；
  `internal`、`intermediate`、伪 Artifact、`deleted=true` 均不能成为交付或回退候选。软删除保留
  来源账本事实，但禁止继续读取、回放为可用文件或再次交付。
- `artifact_read` 正文可以在 LLM 需要时以受限片段进入 observation，但绝不能进入 SSE、Replay、
  用户交付 DTO 或前端；`storageKey`、`storageRef`、本地路径和写文件正文同样不得泄露。

## 当前数据库与职责模型

| 模型 | 权威职责 | 不承担的职责 |
| --- | --- | --- |
| `tool_invocation_ledger` | 每次工具调用的请求、受控终态、observation、状态与关联 | Rich Tool 逐阶段过程、用户文件预览 |
| `runtime_event_ledger` | 所有 Rich Tool 通用的追加式过程事实和 Replay 来源 | 任意工具的业务终态字段、Artifact 正文 |
| `deep_search_execution` | DeepSearch 特有的一对一执行状态和终态投影 | 通用事件流、`stages_json` 动态事实集合 |
| `artifact_ledger` | 真实、可寻址 Artifact 的元数据、来源与可用性事实 | 用户可直连的存储路径、页面展示正文 |
| observation / context | LLM 当前决策所需的受限信息 | 前端展示协议、完整审计载荷 |
| Runtime Event / Replay DTO | 面向用户的安全、可版本化展示投影 | 数据库原始行、存储引用、Artifact 正文 |

## 已完成验证与已知边界

已完成的实际验证包括：

- Java 定向回归：Artifact 准入、最终选择、软删除、DeepSearch 运行事实、Replay mapper 等
  `19` 项测试通过。
- Python 定向回归：Artifact storage / read、工具 observation、`web_fetch` 安全边界等
  `33` 项测试通过。
- 前端 `npm run build`、`npm run lint` 通过；Runtime Provider、reducer、Replay、DeepSearch
  presentation 具有对应 TypeScript / React 测试。
- OpenSpec `harden-artifact-runtime-closure` 严格校验通过；`git diff --check` 无实际空白错误。
- 已在真实 MySQL、中间件和 Python DeepSearch 服务中完成至少一次 ReAct 验收：过程事实先写入后发布，
  DeepSearch 生成两个 Markdown Artifact，History Replay 保持相同稳定事件身份和 Artifact 关联；
  受控展示中不包含网页正文、`storageKey`、`storageRef` 或本地路径。
- 已验证非终态 SSE 客户端断开后的 History 回补语义。

本阶段**没有**实现以下内容，不能在验收或文档中误称已完成：Artifact 正文预览、下载 API、访问授权、
OSS / 对象存储迁移、大文件在线预览、运行中 SSE 续订、Python 内部完整 LLM 诊断账本，以及第二个
Rich Tool。

## 建议的本次提交信息

```text
feat(rich-runtime): 完成 DeepSearch 调研交付与运行事实展示闭环

- 新增独立 DeepSearch Rich Tool、研究工作流、真实搜索抓取和研究产物协议
- 建立 Java 专属 DeepSearch 接入、通用运行事实账本与专属执行投影
- 打通先持久化后发布的 Runtime SSE、History Replay 与前端受控过程展示
- 统一 Rich Progress 稳定事件身份、版本化 presentation 和断线历史回补
- 收紧工具 observation、Artifact 准入、最终交付选择及展示安全边界
- 移除 Java 复用 artifact_read 读取正文的半成品路径，补充运行时与 Artifact 回归测试
```

提交前必须人工审阅工作树。当前分支同时存在 IDE、临时运行、构建缓存和 OpenSpec/技能目录等未跟踪
文件；只应将确认属于本次产品代码、SQL、测试、文档和项目工作流配置的内容纳入提交，不能把
`frontend/.vite`、临时输出或本机密钥配置一起提交。

## 下一版本：文件服务与前端产品化

下一版本建议建立新的 OpenSpec change，主题为：

```text
Artifact 文件服务、交付体验与运行过程 UI 产品化
```

它应在当前已稳定的账本、事件和 Artifact 元数据边界上推进，重点是：

1. **后端拥有的 Artifact Content Access / File Service**
   - 设计受控的预览、下载、内容读取接口；校验 Artifact 可用性、`visibility`、所属 Run/Session 与
     授权范围。
   - 不恢复 Java 通过 Agent `artifact_read` 为用户读取正文的方案，也不让前端访问本地文件路径。

2. **存储抽象与 OSS 接入**
   - 将当前本地 Artifact storage 收敛到后端拥有的存储服务接口，并提供本地开发实现与对象存储实现。
   - 数据库继续保存权威元数据与内部稳定引用；前端只得到受控访问能力或临时 URL，而不是
     `storageKey` / `storageRef`。

3. **Artifact 交付区与文件 Renderer**
   - 最终 `fileList` 成为可用文件交付区，展示名称、类型、大小、来源、生成阶段、访问/不可访问状态。
   - 对 Markdown、JSON、图片、表格等已经有稳定契约的格式逐步增加 Renderer；未知文件使用通用文件
     卡片。Renderer 由内容形态和后端版本化数据驱动，不能按工具名猜测。

4. **统一运行过程 UI**
   - 将现有偏日志式的普通 Tool 与 Rich Tool 展示重构为统一的运行节点模型，提供运行中、成功、失败、
     取消、断线回补等状态覆盖样式。
   - 继续以 `presentation.kind` / `presentation.data` 为唯一 Rich 展示输入；Live 与 Replay 必须保持
     相同语义和主要视觉结构。

5. **文件生命周期与端到端验收**
   - 处理删除、存储失效、下载失败和权限不足的受控反馈；明确文件清理、保留期、迁移和配额策略。
   - 至少验收：DeepSearch 产物生成 -> Live 过程 -> 最终交付区 -> 预览/下载 -> History Replay ->
     软删除后不可访问。

开始该版本前，先审计现有 `ArtifactRuntimeReferenceResolver`、Artifact Ledger、Runtime Event DTO、
前端 `RuntimeProvider` 与 `presentation` 适配器；然后用 OpenSpec 明确访问授权模型和对象存储边界，
不要在当前提交上直接堆兼容代码。

## 后续大版本路线

### 大版本二：第二个 Rich Tool

在文件服务与前端体验稳定后，开发“数据分析交付助手”或另一个具有明确业务价值的 Rich Tool。它应复用
本次确定的底座，但不复制 DeepSearch 业务实现：

- 新工具拥有自己的 Python 执行协议、业务状态机和必要的专属执行投影表。
- `runtime_event_ledger` 继续记录通用追加过程事实；`artifact_ledger` 继续记录真实产物；
  `tool_invocation_ledger` 继续记录单次工具调用终态与 observation。
- 只有具有稳定产品价值的数据形态才新增专属 `presentation` renderer；不要提前给每个工具造表或 UI。
- 新工具的 observation 必须保持可支持 ReAct 下一步决策，且不得把内部完整数据、正文、Prompt 或原始
  模型载荷塞进 SSE / Replay。

### 大版本三及以后：按真实需求启动的能力

- **运行诊断与质量运营**：当模型成本、Prompt/模型版本回归、内部重试或研究质量成为真实问题时，
  再实现 Python durable outbox -> Java Internal Trace Ingestion 的内部诊断链路。它不应默认对普通用户
  前端开放，更不能记录或展示自由形式 Chain of Thought。
- **长期记忆与 RAG 演进**：在明确产品场景、数据规模、权限与保留期后，再将用户偏好、项目记忆、
  向量检索与 Ledger Memory 融合。该项不是当前 Rich Tool 版本的尾项。
- **文件治理与多租户安全**：随 OSS、授权和真实用户数据规模推进加密、审计、删除、留存、配额和权限
  模型；不能以现有本地开发存储的便利性替代这些设计。

## 给下一个 Codex 窗口的启动指令

1. 阅读根目录 `AGENTS.md`、本文和上文列出的三个专题 handoff；以本文的“已完成/未完成”边界为准。
2. 先确认当前提交是否已经包含 `docs/sql/deepsearch-runtime-event-ledger.sql`，并确认目标环境已执行它。
3. 以新的 OpenSpec explore 开始“文件服务与前端产品化”，先审计真实接口和前端数据流，不直接改表或
   把本地 Artifact 路径下发给前端。
4. 任何新增 Rich Tool 都遵守“专属业务执行投影 + 通用运行事实账本 + 通用 Artifact Ledger +
   受控 Runtime 展示投影”的分层；不要恢复 `stages_json` 权威动态事实、前端解析原始 JSON，或 Java
   复用 Agent 工具来实现用户文件预览。
