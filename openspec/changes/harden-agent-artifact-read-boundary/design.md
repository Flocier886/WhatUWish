## Context

`artifact_read` 当前通过 `PythonToolAdapter` 将 ReAct 的原始参数透传至 Python；Python 同时允许 `artifactId`、`storageType`、`storageKey` 定位文件，并把后两者写入 LLM observation 和 structured output。真实运行中，模型读取 DeepSearch 来源材料后复制这些 locator，连续重复读取相同起点。

Report 已采用正确的边界：LLM 提供稳定 Artifact ID，Java 根据 Ledger 判定当前运行的可访问性，随后私下将 locator 提供给 Python。本变更将该模式扩展到 Agent 正文读取，不改变用户文件访问 API。

## Goals / Non-Goals

**Goals:**

- 让模型仅以 `artifactId`、`offset`、`limit` 请求正文片段。
- 在 Java 侧统一完成当前 Session、可见性、角色、软删除、文本类型、locator 完整性和读取预算校验，并保留同 Session 跨 Run 的历史产物复用。
- 使 Python 仅接收 Java 注入的私有 locator，并保证 LLM 可见 observation、structured output 不含 locator。
- 保持 Local 与 S3-compatible Artifact 的读取能力，以及现有工具账本与受控运行展示语义。

**Non-Goals:**

- 不修改 Artifact Content API、前端 Reader、数据库 schema、Rich Tool SSE、Replay 协议或默认 ReAct Prompt。
- 不把 `artifact_read` 升格为 Rich Tool，不增加新的持久化执行表。
- 不实现跨 Run 输入 Artifact 授权或任意二进制/多模态正文解析。

## Decisions

### 1. 用一个专用 Java Tool Adapter 收口 Agent Artifact 读取

`artifact_read` 保持普通工具身份，但由 `ArtifactReadTool` 取代裸 `PythonToolAdapter`。它读取 LLM 参数、调用 Artifact Ledger 解析服务、构造仅供 Java -> Python 使用的调用请求，并将 Python 响应重新投影为 `ToolResultPayload`。授权作用域为当前 Session，不收紧既有跨 Run Artifact 复用能力。

选择此方案是因为 Tool schema、参数拒绝和 LLM observation 都必须在进入 Python 前后收口。只在 Python 中删除 observation 字段不能阻止模型注入 locator，也无法使用当前 Run / Session 权限判断。将全部读取逻辑移至 Java 则会重复现有 Python Local/S3 Storage 实现。

### 2. 复用 Report 的 Ledger 授权原则，但不强行复用其输入对象

新增一个小型 Artifact Read Resolver，责任仅为：按 `artifactId` 查账本，校验当前 Run、Session、`visible`、`output`、未删除、文本类型、单文件大小与 locator，并返回 Java 私有读取 descriptor。

Report 的 resolver 面向报告批量输入与 2 MiB/8 MiB 预算；正文读取面向单文件分段读取。直接复用 Report resolver 会把 Report 的批量语义和异常命名带入普通工具，因此只复用同一准入规则，不复用对象。

### 3. Python `artifact_read` 改为私有 locator 读取端点

Python 保留读取范围、UTF-8 边界和存储 Backend 路由职责，但要求 `artifactId`、`storageType`、`storageKey` 均由 Java 传入。它不再从 Artifact ID 自行反查活跃存储 Backend，不允许裸 `storageKey` 成为 LLM 可选定位方式，也不在 LLM observation / structured output 中返回 locator。

这使 Python 存储实现保持复用，同时消除 "当前 active storage" 与历史 Ledger `storageType` 不一致时的错误探测风险。

### 4. 失败返回受控信息，成功 observation 仅保留决策所需字段

成功 observation 包含 Artifact ID、文件名、正文范围、`hasMore`、`nextOffset` 和正文片段；失败只表达不可访问、不可读或参数无效，不返回 locator、物理路径或底层存储异常。Tool Ledger 可以记录受控状态，但现有 Runtime 展示清洗规则继续生效。

### 5. 工具 schema 是强制边界，不以 Prompt 代替

`artifact_read` 对 LLM 导出的函数 schema 只包含 `artifactId`、`offset`、`limit`。即使模型或旧上下文传入 `storageType`、`storageKey`，Java Adapter 也必须拒绝调用，而不是静默采用或忽略。默认 ReAct Prompt 不增加任何 DeepSearch / Report 专属路由规则。

## Risks / Trade-offs

- [旧测试或脚本直接调用 Python `artifact_read(storageKey=...)` 会失效] → 将其迁移为 Java Adapter 测试；Python 测试用显式私有 Java 风格参数模拟调用。
- [当前 `artifact_save` observation 仍可能带 locator] → 本变更保证 `artifact_read` 不消费或回显它；Artifact producer 对 LLM 的 locator 收口单独审计，避免扩大本次范围。
- [较大的来源材料仍可能需要多次分段读取] → observation 提供准确 `nextOffset`；不实现“自动读完整文件”，避免一次性污染上下文。
- [模型仍可能在业务上选择错误工具] → schema 和边界修复消除重复 locator 循环，但不承诺用规则替代模型路由；DeepSearch / Report 的专属 observation 继续只提供业务交接信息。

## Migration Plan

1. 部署 Java 与 Python 变更为同一版本，避免新 Java 向旧 Python 调用时仍发生 locator 回显。
2. 先跑 Python 定向工具测试，再使用已有本地依赖的 Java 定向测试；不执行 `mvn install`，不下载新依赖。
3. 由用户通过 IDEA 正常启动服务，验收 DeepSearch 来源包 -> Report 的自然任务，以及需要分段读取的文本 Artifact。
4. 若需回滚，恢复工具装配与旧 Python 合同即可；Ledger、Artifact 数据和用户文件 API 均未迁移。

## Open Questions

- `artifact_save` 和普通 `web_fetch` producer 是否也仍向 LLM 输出 locator，需在本变更验收后以独立审计确认，避免扩大本次修复范围。
- 当 DeepSearch 交付“来源材料包”且用户要求正式报告时，是否需要后续产品化的显式任务交接策略；该问题不通过默认 ReAct Prompt 解决。
