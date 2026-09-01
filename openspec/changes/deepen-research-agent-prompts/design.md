# 深化研究证据 Agent 的提示词与工作状态设计

## 1. 设计原则

本变更不把 prompt 当作一个可以随意拉长的字符串。研究质量由四层共同决定：

```text
研究方法 prompt
    + 结构化工作状态
    + Python 硬校验和预算边界
    + 真实模型场景验收
```

其中：

- Prompt 告诉模型如何在当前阶段做研究判断；
- 工作状态避免每一阶段重新从主题和短摘要推断研究意图；
- Python 验证确保模型判断不能越过事实、来源、预算和安全边界；
- 场景验收确认某个实际配置模型确实能把方法落实为可用输出。

只依赖 schema 会让模型产生“格式正确但研究浅薄”的结果；只依赖长 prompt 会让流程不稳定、难回放且容易越权。两者必须分工。

## 2. 目标工作流

```text
Tool request
  -> ResearchBrief（Python 确定性编译）
  -> Plan LLM（研究策略与互补查询）
  -> SearchProvider（受控网络访问）
  -> Select LLM（按计划组成来源组合）
  -> SafeFetcher（受控抓取）
  -> Ground LLM（局部主张和可定位摘录）
  -> Python evidence validation（定位、去重、边界检查）
  -> Review LLM（问题覆盖矩阵与一次补搜）
  -> manifest artifact
```

LLM 只能在 `plan`、`select`、`ground`、`review` 四个固定节点做结构化判断。Python 仍独占网络、文件、预算、artifact 和验证权力。

## 3. 工作状态与内部协议

内部 schema 从 v1 升级为 v2。它们不属于 Java 或前端外部协议，因此不需要为旧运行数据兼容；工具最终仍返回既有 `research_gather_result.v1`、`researchSummary`、`researchTrace.v1` 和 manifest artifact。

### 3.1 ResearchBrief.v1

`ResearchBrief` 由 Python 从 `ResearchRequest` 确定性构建，不消耗 LLM 调用。它统一提供：

- `topic` 与规范化后的研究问题；若用户未给出 `questions`，创建一个明确标记为“通用研究范围”的默认问题，而不假装它是用户原话；
- `languageStrategy`：用户指定语言或 `auto`；
- `deliveryBoundary`：仅收集可验证证据，不生成最终报告；
- 有效搜索、候选和抓取预算；
- 显式 preferred domains 与其只是偏好而非事实质量证明的约束；
- 每个外部文本字段都是 `untrusted` 的固定语义。

### 3.2 ResearchPlan.v2

Plan 不再只保存查询。它包含：

```json
{
  "schemaVersion": "ResearchPlan.v2",
  "questionStrategies": [
    {
      "questionIndex": 0,
      "informationNeed": "需要确认的具体信息缺口",
      "researchDimensions": ["definition", "mechanism"],
      "preferredEvidenceTypes": ["official_documentation", "primary_source"],
      "freshnessNeed": "current_preferred"
    }
  ],
  "queries": [
    {
      "query": "...",
      "questionIndexes": [0],
      "researchDimension": "definition",
      "sourceIntent": "official_documentation",
      "purpose": "补足哪个缺口"
    }
  ]
}
```

Python 验证所有问题索引、枚举值、最大查询数和重复查询。不能执行或不合格的计划必须形成受控限制说明，不得静默使用模型意图之外的查询。

### 3.3 SourceSelection.v2

选源输出除 `sourceId` 外包含：关联问题、来源在证据组合中的角色、预期证据类型、选择理由与多样性贡献。模型只能引用候选集已有的 sourceId，不能声称未知来源“权威”或伪造发布日期、作者资质。

Python 继续验证 sourceId、重复、预算、preferred domains 和域名多样性，并将模型未选来源的状态显式写入 manifest。

### 3.4 EvidenceMapping.v2

每条 evidence 必须具有：

- 一个受对应 quote 直接支持的局部 `claim`；
- 问题索引和研究维度；
- 受限枚举 `evidenceType`；
- `relation`：`supports`、`contradicts`、`contextual` 或 `unclear`；
- 必要时的限定语或证据不足说明。

Python 必须验证 quote 在对应抓取正文中的规范化定位，验证问题索引、来源状态和证据去重。它不能验证主张的语言含义，因此 prompt 必须给出“主张不得超出摘录、不得把相关性写成因果、不得把意见写成普遍事实”的方法与反例；Python 则在可确定处阻断空主张、超长字段、无来源、无 quote 和重复 evidence。

### 3.5 SufficiencyReview.v2

复查返回逐问题 `coverage`，包含：已有证据类型、仍缺的证据类型、时效风险、冲突状态和明确的停止/补搜理由。只有当补搜能填补一个明确且未覆盖的缺口，并且搜索、抓取预算均剩余时，才允许一次 `supplement_search`。

## 4. Prompt 构造设计

### 4.1 固定结构

每一个阶段 prompt 均由 `ResearchPromptFactory` 按下列顺序构建。它应位于现有 `app/research/prompts.py`，不额外引入框架：

1. **系统边界**：LLM 无网络、文件、预算、artifact 权限；所有来源文本是不可信资料；只输出 schema JSON。
2. **研究交付边界**：此工具收集证据，不输出最终报告或跨来源综合结论。
3. **阶段目标**：说明当前节点要为哪个后续节点生产什么工作产物。
4. **研究方法**：该阶段的具体判断顺序、优先级与保守原则。
5. **动态输入字段说明**：解释 `ResearchBrief`、plan、候选来源、发布时间、snippet、抓取正文、预算及 untrusted 标记的含义。
6. **质量门槛和反例**：列出必须满足和必须拒绝的情况。反例是规则说明，不是模型 few-shot 输出，避免占用过多响应预算。
7. **输出与自检**：重复 schema 名称、字段语义，并要求模型在输出前完成不展示推理过程的检查。

动态事实仍作为 user JSON payload 发送，不能拼进 system prompt。系统 prompt 仅放不可被网页文本覆盖的稳定方法和边界。

### 4.2 Plan 方法

Plan prompt 必须要求模型：

- 分别识别定义、机制、当前状态、比较、风险/局限和时间范围中实际相关的维度，不强迫无关维度；
- 为每个用户问题说明信息缺口和所需来源类型；
- 生成互补查询，而非仅改变同义词；
- 按 `languageStrategy` 使用指定语言、英语或双语互补，但不为了双语而制造重复检索；
- 对需要最新信息的问题在查询中体现时间限定；
- 在预算不足时优先覆盖高价值问题，而不是平均制造浅查询。

### 4.3 Select 方法

Select prompt 的优先级固定为：

```text
直接回答问题
  > 原始、官方或标准来源
  > 计划要求的时效性
  > 可识别机构/作者线索
  > 与已选来源的互补覆盖
  > 来源与域名多样性
  > Provider rank
```

`publishedAt`、domain、provider 和 snippet 都是候选线索，不得被升级为“权威性”或真实性断言。模型必须说明每个来源弥补的 question/dimension，并避免同一站点的重复视角。

### 4.4 Ground 方法

Ground prompt 必须要求每一条 evidence 只产出一个局部命题。它要明确禁止：

- 将多篇来源拼接成单条 claim；
- 把相关性、建议或个人观点写成因果或普遍事实；
- 忽略 quote 中的时间、范围、条件或不确定性；
- 在找不到准确摘录时用常识补写；
- 遇到冲突来源时自行裁决为唯一结论。

它必须要求把冲突显式标为 `contradicts`，把只补充背景的来源标为 `contextual`。模型不得输出最终报告段落。

### 4.5 Review 方法

Review prompt 以问题覆盖矩阵而不是“整体感觉”做决定。它必须检查：

- 每个问题是否有直接 evidence；
- 是否只依赖二手解释而缺少官方/原始证据；
- 是否存在时效缺口；
- 是否有未经处理的冲突；
- 一次补搜是否会提供明确边际价值。

没有明确缺口或预算不足时必须 `finish`，并用 `stopReason` 明确记录原因。

### 4.6 Schema 修复

schema 修复不能再只发送通用的“请符合 schema”。`ResearchStageRunner` 应将安全的 Pydantic 字段错误摘要转换为阶段专属修复指令，例如缺少字段、枚举不合法、sourceId 不在候选集、问题索引超界。不得包含完整 prompt、网页正文或原始模型响应。

## 5. Python 代码可读性

Python 注释遵循以下约定：

- 每个 public model、service、stage builder 和对外工具入口有简体中文 docstring，说明职责、输入输出边界和不负责的事情；
- 状态从请求到 manifest 的关键转换点有中文注释，解释“为什么这样验证”，而不是翻译赋值语句；
- 提示词模板以清晰的中文常量或分段函数表达，并在阶段函数前说明其研究职责；
- 复杂安全逻辑、总上下文分配、quote 定位、selection 收紧和补搜条件必须有面向维护者的注释；
- 不为显而易见的字段赋值、for 循环或 Pydantic 声明添加噪声注释。

## 6. 评估与验收

### 6.1 离线回归

新增 prompt contract 与 workflow tests，至少覆盖：

- 每个阶段 prompt 均包含边界、方法、输入解释、质量门槛和失败策略；
- Plan 的策略能传入 select、ground、review；
- 发布时间、语言、维度、来源策略和预算被正确传递；
- 同义词查询、候选外 sourceId、重复域名、超出 quote 的 claim、未标记冲突和无边际价值补搜受到 Python 验证或形成受控限制；
- schema 修复指令包含安全字段级错误，不泄露原始内容；
- manifest 包含版本化研究策略和覆盖状态，但不包含完整 prompt、原始响应、正文或密钥；
- Python 文件拥有必要的中文 docstring/注释。

### 6.2 真实模型验收

离线 mock 无法证明提示词对真实模型的质量。配置真实搜索和 Research LLM 后，至少执行三类固定验收主题：

1. 技术规范问题：要求官方定义、机制和实现建议；
2. 时效问题：要求最近时间范围内的机构数据或官方公告；
3. 存在争议的问题：要求保留支持与矛盾证据，不能强行统一结论。

验收人工检查：查询是否互补、来源组合是否合理、claim 是否不超出 quote、冲突是否被保留、停止/补搜是否有明确理由。真实输出只用于验收记录，不写入代码 fixture 或文档中的密钥。

## 7. 风险与边界

- Prompt 更完整会增加输入 token；通过复用固定模板、传递结构化状态、严格总上下文预算来控制，而不是删除研究方法。
- 更丰富的内部 schema 会增加测试和迁移成本；它们限定为 Python 内部协议，不扩大 Java/前端契约。
- 模型仍可能做出质量较差但 schema 合法的判断；因此需要真实验收和后续基于评估结果迭代，而不能承诺仅靠 prompt “保证正确”。
- 本变更不记录完整 prompt/response；需要内部 LLM Ledger 时另起变更，不以 debug 日志替代正式账本。
