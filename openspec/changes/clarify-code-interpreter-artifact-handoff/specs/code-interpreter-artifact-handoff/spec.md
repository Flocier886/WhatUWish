## ADDED Requirements

### Requirement: 多步分析与产物登记分工

系统 SHALL 让 `code_interpreter` 内部 Agent 完成授权输入分析、`outputs/` 文件写入和结论生成；仅在内部执行成功后，由工具外层持久化并登记实际输出，再向主 Agent 声明已登记的 Artifact ID。内部 Agent MUST NOT 以取得尚未登记的输出 Artifact ID 作为完成条件。

#### Scenario: 委托包含最终文件 ID 要求

- **WHEN** 主 Agent 的委托要求读取授权来源、写报告并返回最终文件 Artifact ID
- **THEN** 内部 Agent 在报告与结论完成后能够收口，工具登记该报告后再将真实 Artifact ID 返回主 Agent

#### Scenario: 内部分析尚未完成

- **WHEN** 输入读取、要求的计算或报告写入尚未完成
- **THEN** 终答判定不能仅因已有某个输出路径就认为任务完成

#### Scenario: 执行或登记失败

- **WHEN** 内部执行失败、取消、耗尽步骤或外层登记失败
- **THEN** 工具不声明有效的输出 Artifact ID，保留明确失败状态
