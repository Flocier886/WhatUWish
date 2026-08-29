# 自研 Agent 项目源码梳理与包装上下文

> **记录时间：2026-08-22。**
>
> 本文用于用户或新 Codex 窗口恢复“源码复习、项目理解、面试表达和简历包装”这条长期讨论线，避免窗口
> 切换后丢失用户真正关注的重点。它不是实现规格，不授权自动修改业务代码，也不替代各阶段 release handoff
> 对完成事实、验收证据和已知问题的权威记录。

## 1. 当前阶段与协作角色

用户已经完成实习项目 SmartCS 的第一轮梳理，现在开始系统梳理自研项目
`ai-agent-station-study`。当前主要任务不是继续开发，而是：

1. 沿真实源码重新建立完整、可解释的项目认知；
2. 找出项目真正有价值、能区分于普通 Agent Demo 的工程亮点；
3. 把产品场景、架构设计、技术取舍、问题演进和未来拓展组织成立体的项目故事；
4. 准备能够经受追问的面试表达，而不是只背简历上的功能名；
5. 在用户明确要求后，再将梳理结果压缩成简历、项目介绍或问答材料。

Codex 在本阶段担任“源码梳理与项目包装辅助角色”：

- 先基于真实代码和交接文档解释事实，不凭印象泛讲；
- 帮用户建立调用链、职责边界、关键类和数据合同的心智模型；
- 把内部实现翻译成面试官能理解的业务价值和工程能力；
- 主动指出容易被追问的设计取舍、故障边界和可演进点；
- 根据用户掌握程度调整深度，不把每次讨论都扩大成实现方案；
- 当前仅梳理时不擅自改代码、创建新功能或重构架构。

## 2. 用户当前理解程度与复习优先级

“相对更不了解”不等于完全不了解。回答时不得把用户描述成不了解自己的项目；应把下面内容视为源码复习
优先级，而不是能力评价。

### P0：文件处理、Artifact 内容访问与对象存储

这是用户目前最模糊的板块。相关能力是在后续版本中升级的，用户当时没有做足够细的代码审核，因此需要从
业务链路、领域职责、接口合同到真实存储路径完整梳理。

优先建立下面这条主链心智模型：

```text
Python / Java Tool 产生文件
  -> Artifact Storage Port
  -> Local / S3-compatible Backend
  -> Artifact descriptor
  -> Java Artifact Ledger 登记
  -> ArtifactDeliveryFile 安全投影
  -> metadata / preview / streaming download
  -> 前端 Content Gateway / Renderer Registry / Reader
  -> Live、final fileList、History Replay 使用同一文件身份
```

源码审核至少需要覆盖：

- Artifact 与普通 LLM 文本、Tool observation、数据库业务记录的区别；
- `artifact_ledger` 的身份、来源、角色、可见性、locator、软删除和幂等语义；
- Python `ArtifactStorageBackend`、Local/S3 Backend、runtime registry 与 `persist_text/persist_bytes/persist_file`；
- Java `ArtifactContentAccessService`、授权 Port、`RoutingArtifactContentStore`、Local/S3 Backend；
- 为什么前端只使用 `runId + artifactId`，不能读取 `storageKey/storageRef`；
- metadata、preview、download 的不同职责，以及 download 为什么使用流式转发；
- `preview.kind + preview.schemaVersion`、Preview Policy 和 Renderer Registry 的精确版本匹配；
- Artifact 正文为什么不进入 SSE、Replay、Ledger payload 或默认 observation；
- Local/S3 共存、历史迁移、rollback、对象缺失、MinIO 不可达和软删除时如何降级；
- 当前已经验证的完成事实与仍需单独处理的已知问题。

这部分梳理的目标不是记住所有类名，而是用户能够回答：文件从工具生成开始，如何安全地成为可回放、可预览、
可下载、可迁移且不泄露内部存储位置的正式产物。

### P1：Rich Tool 跨语言流式协议、运行事实与前端实时展示

用户对此已有一定理解，但还需要结合源码审核，尤其要区分 Python 上游协议、Java 耐久事实、Live Runtime
Event、History Replay 和前端状态投影。

优先建立下面这条主链心智模型：

```text
Python Rich Tool 工作流
  -> versioned SSE event（executionId / eventId / sequence / phase / status）
  -> Java Stream Client 解析和协议校验
  -> 专属 Runtime Fact Service
  -> 同一事务登记 Artifact、追加 runtime_event_ledger、更新专属执行投影
  -> 事务提交后发布 TOOL_PROGRESS / ARTIFACT_CREATED
  -> Live SSE Gateway / Reducer
  -> RuntimeOperation 聚合与 presentation adapter
  -> History Replay 从同一已提交事实重建
```

源码审核至少需要覆盖：

- 普通工具协议与独立 Rich Tool SSE 协议为什么分开；
- `tool_invocation_ledger`、`runtime_event_ledger`、`deep_search_execution`、`artifact_ledger` 分别负责什么；
- 事件顺序、上游事件 ID、幂等、sequence gap/conflict 和 execution identity 如何校验；
- 为什么执行事实必须“先事务持久化，再 SSE 发布”；
- Live 发布失败、客户端断开、重复事件、终态失败和孤立已提交事实如何处理；
- `TOOL_STARTED / TOOL_PROGRESS / TOOL_RESULT / ARTIFACT_CREATED` 的区别；
- `presentation.kind + presentationSchemaVersion + presentationData` 如何驱动过程 UI；
- 为什么前端不能按工具名或动态 JSON 猜测展示形态；
- Runtime reducer、RuntimeOperation、Workspace selection 和 Renderer 各自拥有哪一层状态；
- Live 和 Replay 为什么必须共享稳定事实身份，同时又允许展示层重新组织顺序；
- 耐久阶段流与高频内容增量流的区别。

这部分当前并非“完全不完善”：DeepSearch 已经打通独立协议、耐久过程事实、Live、Replay 和前端展示闭环。
但它仍有较多 DeepSearch 专属实现。未来引入 Report 和图片生成时，预计需要抽取或补充足够小的通用 Rich
过程记录能力，并增加 Report 内容 delta、Report/Image 专属协议、Projection 和 Renderer。回答时应将其表述为
“已有可工作的首个垂直实现，第二、第三个 Rich Tool 会验证并沉淀其通用性”，而不是笼统说成当前不能用。

### P2：其余板块的源码复核

用户对其他主要板块总体已经理解，只需要结合源码重新核准细节、补齐追问和形成表达。后续可按实际讨论推进：

- ReAct 决策循环、工具选择、Observation 与错误恢复；
- Ledger、Memory、Session/Run、LLM Invocation、Tool Invocation 的职责分离；
- Artifact 跨 Run 复用和事实记忆；
- Java/Python Tool Runtime 与 Master-style Skill Runtime；
- DeepSearch 研究工作流、证据、Artifact 和质量边界；
- Runtime Workbench、Conversation、Activity、Files 和 Reader 的产品化展示；
- 旧功能的预热、动态加载、工作流、工厂模式等设计及其演进价值；
- LangGraph、LangChain、Spring AI 与当前自研运行时各自处于什么抽象层。

## 3. 项目包装时必须保持的语义权重

### 3.1 项目不是“只有一个 ReAct 的简单 Agent”

当前决策层确实相对轻，主要为 ReAct；不能伪造已经存在复杂多 Agent 编排。但项目价值不能因此被压缩为一个
简单循环。真正可讲的主体是：

```text
模型决策与工具调用
  + Java/Python 跨语言工具运行时
  + Rich Tool 长任务与实时过程协议
  + Ledger / Memory / Artifact / Observation 的事实分层
  + Live / Replay 一致的运行展示
  + 安全文件服务、对象存储和内容 Renderer
  + 可继续接入 Report、Image、Multimodal/RAG 等厚工具的能力底座
```

“脚重头轻”既是潜在追问，也是可以解释的架构取舍：决策器保持可替换和相对薄，复杂业务能力下沉到独立
Rich Tool，运行事实、产物和上下文治理由平台承接。回答时既不能把这一点包装成绝对优点，也不能因决策层
不复杂而否定整个项目；应说明当前业务阶段为何足够、复杂工作流何时才值得引入，以及未来如何接 LangGraph、
更复杂 workflow 或 A2A。

### 3.2 产品价值与技术深度必须同时存在

用户不接受两种极端表达：

- 只写产品结果，导致面试官误以为没有亲自开发；
- 堆内部类名和实现术语，导致简历没有业务感或外部不可理解。

理想表达应同时包含：真实用户场景、关键工程动作、量化或可验证结果、设计取舍和业务收益。例如不要只说
“实现 Artifact Ledger”，而应解释它如何让跨工具、跨 Run 的研究产物能够被追踪、回放、再次消费和安全交付。

### 3.3 目标是能经受追问，不是只生成漂亮文案

每个亮点最终都应能够展开为：

```text
为什么做
-> 原流程有什么问题
-> 核心链路如何工作
-> 为什么这样分层
-> 遇到过什么边界或故障
-> 如何验证
-> 有什么代价
-> 下一步如何演进
```

用户担心新功能中有较多 AI 辅助实现、源码熟悉度低于旧功能。因此梳理时要优先帮助用户真正掌握调用链和
设计理由，并通过追问暴露薄弱点；不能只给一组高级名词让用户背诵。

### 3.4 项目要讲成立体的演进故事

用户希望表达的不只有当前功能，还包括：

- 早期旧功能解决过什么问题、有哪些有效工程设计；
- 为什么旧流程最终暴露出任务效果、工作流、上下文和记忆漏洞；
- 新架构如何吸收经验并重新划分决策、工具、事实和产物职责；
- 旧功能未来能否演进为特定场景 Rich Tool 生成器、决策子层或 A2A 子 Agent；
- 当前项目在人手和时间有限时选择了什么优先级；
- 哪些拓展方向已经有架构承接点，哪些仍需进一步建设。

旧功能可以作为架构演进和未来方向的一部分，但不能喧宾夺主地让面试官误以为当前核心仍依赖效果不佳的旧
流程。新旧结合的价值在于证明用户理解失败原因和演进路径，而不是把两套状态混在一起。

### 3.5 技术栈比较要落在抽象层和真实替换边界

- Spring AI 与 LangChain 更接近模型调用、Prompt、Tool、RAG 等应用组件层；
- LangGraph 更接近有状态图编排、节点跳转、checkpoint 和工作流运行时；
- 当前项目的部分旧工作流能力可以用 LangGraph 替代或重新实现，这不等于 Ledger、Artifact、文件服务、
  Rich Tool 业务实现和前端交付层都会被替代；
- 当前新架构中最容易由 LangGraph 接管的是决策/编排层，其他板块更适合作为其外围能力、节点服务或平台基础；
- 用户以 Java 为主语言，可以说明了解 LangGraph 的适用位置和替换边界，不需要假装整个项目基于它实现。

### 3.6 与 SmartCS 的对比不要只做“谁更复杂”

两个项目未来会同时用于面试：

- SmartCS 是实习项目，体现接手既有系统、在业务约束中定位问题和完成大改的能力；
- 自研项目体现从需求、架构、运行时、事实治理、跨语言工具、文件交付到前端体验的整体所有权；
- 自研项目开发时间更长不等于每个页面或功能都必然显得更复杂，许多时间投入在通用底座、边界修复和真实
  闭环上；
- 包装时应让两者互补，而不是把自研项目强行说成在每一项上都碾压 SmartCS。

## 4. 当前事实、面试包装目标与未来计划的组织方式

为了在源码梳理时不混淆状态，内部讨论使用三个层次：

1. **当前已验证事实**：以代码、测试和 release handoff 为依据；
2. **面试版本的目标叙事**：围绕完整业务场景组织已有能力和近期计划，用户会决定最终简历如何表达；
3. **未来演进**：Report、图片生成、多模态、复杂 workflow、A2A、RAG 等架构承接点。

区分层次是为了保证梳理准确、避免后续自己答乱，不是要求每次回答都用“未实现、未完成”削弱项目。默认应
先回答用户真正询问的能力、架构和包装重点；只有某个状态会实质影响判断时，才简洁说明边界。

Report 与图片生成的后续意向以 `docs/rich-tool-fast-follow-intent.md` 为准。其语义必须保持：快速接入是复用
master 核心逻辑和本项目现有底座，不是做功能阉割版；目标包括完整 Ledger、Rich Runtime、Artifact、Live、
Replay、Renderer 和图片工作台适配。

## 5. 后续每个板块的建议梳理产物

用户每提出一个板块或具体问题，Codex 可以按需要提供以下内容，不必每次机械输出全部项目：

1. 一句话业务定位；
2. 用户视角的完整链路；
3. 核心类、接口和数据对象地图；
4. 每层职责与明确不承担的职责；
5. 最关键的设计取舍；
6. 真实异常、降级、幂等、顺序或安全边界；
7. 当前代码中最值得用户亲自阅读的入口和顺序；
8. 可用于简历或项目介绍的外部表达；
9. 面试官可能继续追问的问题；
10. 用户回答后再校准的薄弱点。

解释源码时优先从完整链路进入，再下钻具体类；不要一上来枚举大量文件。用户已经掌握的内容可以快速核准，
不熟悉的 P0/P1 板块应结合代码逐步建立心智模型。

## 6. 当前建议的总体复习顺序

```text
第一阶段：Artifact / 文件处理服务 / 对象存储 / Renderer
        ↓
第二阶段：Rich Tool Python SSE / Java Runtime Fact / Live / Replay / 前端状态
        ↓
第三阶段：Ledger / Memory / Observation / ReAct 主链复核
        ↓
第四阶段：DeepSearch 业务工作流与首个真实业务闭环
        ↓
第五阶段：Skill、普通 Java/Python Tool、旧功能和架构演进
        ↓
第六阶段：统一项目介绍、亮点、追问题库和简历压缩
```

这个顺序不是不可调整的课程表。用户接下来可以从任何具体类、链路、疑问或面试表达切入；Codex 应维持上述
语义权重并把新结论持续映射回整体项目故事。

## 7. 源码梳理中确认的后续配置一致性事项

### 7.1 Python Artifact Storage 尚未接入统一 YAML 配置（2026-08-25）

已确认 Python Tool Service 已有统一配置加载器：`config/application.yaml`、本机私有
`config/application.local.yaml` 与环境变量按优先级合并，`web-search`、`web-content`、
`research-runtime`、`server` 等配置段已通过该加载器读取。

但 `app/runtime/artifact_storage.py` 中的 `ArtifactStorageSettings.from_environment()` 当前直接读取
`AI_AGENT_ARTIFACT_STORAGE_*` 与 `AI_AGENT_ARTIFACT_S3_*` 环境变量，未调用该统一 YAML 加载器。因此：

- 默认 Local Artifact Storage 可直接启动，不要求用户在每次启动命令中手输配置；
- 但若要在本地启用 MinIO/S3，现状只能由进程环境变量注入 endpoint、bucket、凭证、prefix 等配置；
- 即使用户将对应配置写入现有 Python YAML，Artifact Storage 当前也不会读取，和项目既有“统一配置文件优先、
  环境变量供部署覆盖”的设计目标不一致。

后续若进入配置收口，应以新增正式 `artifact-storage` YAML 段并复用 `load_application_configuration()` 为方向，
保持 `application.yaml -> application.local.yaml -> 环境变量` 的优先级。设计时还必须核准 Java 内容访问端与
Python 写入端对 Local 根目录、S3/MinIO endpoint、bucket、prefix、凭证和 `storageType` 的一致性，避免 Python
写入和 Java 预览/下载读取到不同物理存储。本记录仅保留待修事实，不授权当前源码梳理阶段自动改造配置链路。
