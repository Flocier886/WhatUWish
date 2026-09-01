## Context

当前 `runtime_event_ledger` 已按事件实时提交，但 DeepSearch 仅持久化阶段摘要和计数器。Python 运行时已经拥有候选来源、选源、抓取、证据和 artifact 元数据；这些安全且有展示价值的事实没有形成 Java 可消费的阶段契约。现有 `DeepSearchRuntimeFactService` 又以标量白名单丢弃数组数据。

## Goals / Non-Goals

**Goals:**
- 让实时 SSE 与持久化运行事实携带同一份、版本化、限量的展示投影。
- 保留公开来源身份、抓取状态、受限摘要、证据定位与 artifact 引用，支持后续前端和历史读取。
- 保持过程事实追加式；DeepSearch 专属表只保存稳定执行投影。
- 将本轮 Rich Tool Java 代码改为可逐行审阅的格式。

**Non-Goals:**
- 不保存网页全文、完整报告、完整证据包、prompt、原始模型/HTTP 响应、token、密钥或本地绝对路径。
- 不新增 DeepSearch 专属前端、Replay API、来源资产库或按阶段拆分的业务表。
- 不让 Python 直接生成 Java observation、ledger 实体或前端 DTO。

## Decisions

### 1. 采用“阶段专属 presentation DTO + 通用事件外壳”

Python 每个稳定阶段携带受控 `presentation` 描述，Java DeepSearch mapper 将其映射为强类型展示 payload。`runtime_event_ledger` 继续使用 `presentation_kind`、`payload_schema_version`、`payload_json` 保存数据，`message` 只作阶段标题和降级文本。

不使用通用任意 JSON 白名单：它无法审计字段、长度和敏感内容。也不新增候选/抓取/证据表：这些是按序回放事实，不是独立资产。

### 2. 分阶段保留最小有用信息

- 搜索：子查询、最多 8 条候选来源的 `sourceId/title/url/domain/provider/snippet`。
- 选源：最多 8 条已选来源与受限选择理由。
- 抓取：最多 8 条来源的公开身份、状态、正文长度、截断标记和受控错误码。
- 证据：最多 12 条来源引用、claim、最多 240 字符 quote preview 和验证状态。
- artifact：既有 artifact 引用和安全元数据。

公开 HTTP(S) URL 可展示，但必须由现有 URL 安全归一化逻辑产生；正文不进入 payload。

### 3. 继续即时提交，不复制 master 的内存终态真相

Java 在每条 Python SSE 到达时完成 mapper、artifact 登记、事件插入、执行投影更新和提交后发布。允许局部临时对象用于单条事件映射，但不在 Java 聚合来源列表后一次性写入 `stages_json`。

### 4. 显式 presentation 传输模型

`TOOL_PROGRESS` payload 增加 `presentationKind`、`presentationSchemaVersion` 与受控 `presentationData`，保证实时 SSE 与账本字段一致。前端只依据 kind/schema 渲染，不能依据工具名解析任意 JSON。

### 5. 可读性是功能交付条件

本变更新增或修改的 Java 代码必须按常规多行格式组织：注解和字段分行、方法签名分行、builder 每字段一行、复杂条件拆解、mapper XML 保持可读缩进。不得以行为不变为由保留压缩单行实现。

## Risks / Trade-offs

- [展示载荷膨胀] → 每阶段对象、字符串、数组数量有硬上限，测试断言序列化长度与敏感字段拒绝。
- [Python/Java 协议漂移] → schema 版本、强类型 mapper 和拒绝未知字段。
- [实时与历史不一致] → 使用同一 Java presentation payload 同时写账本和提交后发布。
- [未来工具误用 DeepSearch payload] → 通用账本只保存外壳，kind 对应 DTO 仍由工具专属模块拥有。

## Migration Plan

1. 扩展 Python 阶段事件和定向测试。
2. 引入 Java presentation DTO/mapper，替换标量白名单。
3. 复用已有表字段，无需新表或数据迁移；历史记录保留为空/旧计数 payload。
4. 格式化本轮 Rich Tool Java 文件并运行 Java、Python和真实 ReAct 验收。
