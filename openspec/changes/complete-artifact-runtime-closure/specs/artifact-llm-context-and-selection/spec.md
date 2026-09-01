## ADDED Requirements

### Requirement: 当前工具产物的 LLM 可见摘要
系统 SHALL 在工具执行完成后，将当前 tool call 的可见 artifact 摘要附加到实际传给下一轮 ReAct 的 `llmObservation`。摘要 MUST 包含 artifactKey、文件名或名称、类型、摘要和按需读取方式，且不得包含文件正文。

#### Scenario: 可见文件产物
- **WHEN** 当前 tool call 登记了至少一个 `visibility=visible` 的 artifact
- **THEN** 下一轮 LLM 收到的 observation 包含这些 artifact 的受控摘要和可引用 artifactKey，且 tool ledger 保存同一份最终 observation

#### Scenario: 内部产物
- **WHEN** 当前 tool call 仅登记 `visibility=internal` 的 artifact
- **THEN** artifact 仍可在运行期和 ledger 中追踪，但不得被追加到 LLM observation 或最终交付候选集

### Requirement: 稳定 artifactKey
系统 SHALL 为每个 runtime binding 生成在该 run 内唯一的 artifactKey，格式为 `toolCallId::artifactId`。artifactKey MUST 可映射回已登记的 binding，且同一 tool call 下同名文件不得产生歧义。

#### Scenario: 同一工具调用输出同名文件
- **WHEN** 一个 tool call 生成两个文件名相同但 artifactId 不同的文件
- **THEN** 系统为两个文件生成不同 artifactKey，且二者均可被独立读取和选择

### Requirement: 最终产物选择
系统 SHALL 在最终响应生成阶段向 LLM 提供当前 run 的可见可交付 artifact 候选及选择协议。解析器 MUST 仅接受已登记且可见的 artifactKey，并产出与文本总结分离的文件结果。

#### Scenario: LLM 显式选择文件
- **WHEN** 最终 LLM 响应在 `$$$` 分隔段中给出一个或多个有效 artifactKey
- **THEN** 系统返回分隔段前的总结文本和按 key 顺序去重后的选中文件引用

#### Scenario: LLM 给出非法 key
- **WHEN** 最终 LLM 响应包含不存在、重复或不可见的 artifactKey
- **THEN** 系统忽略无效和重复 key，不得交付未登记或内部文件

#### Scenario: LLM 未选择文件
- **WHEN** 最终 LLM 响应不包含有效 artifactKey
- **THEN** 系统仅在存在可见 `artifactRole=output` artifact 时按受控回退规则提供候选文件，否则只返回文本总结
