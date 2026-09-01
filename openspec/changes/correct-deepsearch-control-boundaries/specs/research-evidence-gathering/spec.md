## MODIFIED Requirements

### Requirement: 由 Python 裁决的研究深度预算

系统 MUST 由 Python 根据 `researchDepth`、运行时硬上限和调用方可选上限计算有效预算。每项有效预算 MUST 不大于对应深度的产品默认值与运行时硬上限；调用方仅能传入更小值以收紧预算，传入更大值或未传入时 MUST 不得放宽深度默认值。

#### Scenario: quick 请求带有大于默认值的预算
- **WHEN** 请求的 `researchDepth` 为 `quick`，但调用方传入大于 quick 默认搜索、候选、抓取或迭代上限的值
- **THEN** Python MUST 使用 quick 默认值而不是调用方放大的值
- **AND** 对外阶段事件和最终结果 MUST 反映实际执行的受限预算与次数

#### Scenario: 调用方收紧研究预算
- **WHEN** 调用方传入小于对应深度默认值的有效预算
- **THEN** Python MUST 使用该更严格上限
- **AND** 调用方不得借此突破运行时硬上限或改变未指定字段的深度默认值

### Requirement: 互补页面覆盖优先于同域硬拒绝

系统 MUST 将域名多样性作为来源选择的质量信号，而不是 Python 的同域硬拒绝条件。Python MUST 继续校验候选集、重复、问题范围、证据类型、偏好域和抓取预算；只要多个不同 URL 通过这些硬约束，系统 MUST 允许同一官方域内的互补页面被选择和抓取。空选源后备策略 MUST 先偏好跨域候选，再使用同域不同 URL 填补剩余预算，并始终遵守偏好域约束。

#### Scenario: 多页官方 API 文档
- **WHEN** 来源选择模型为同一官方文档域提出多个不同 URL，且它们分别覆盖端点、参数或响应字段
- **THEN** Python MUST 不得仅因这些 URL 同域而拒绝其中任意页面
- **AND** 每个来源仍 MUST 在抓取后通过独立 quote 定位验证才能形成 evidence

#### Scenario: 选源拒绝可诊断
- **WHEN** Python 因候选集、范围、证据类型、偏好域、重复或预算原因拒绝来源
- **THEN** 日志 MUST 输出受控的原因计数与候选/提议/接受数量
- **AND** 日志 MUST 不包含 Prompt、网页正文、原始模型输出、密钥或完整候选 URL 列表
