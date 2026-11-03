## ADDED Requirements

### Requirement: 完整数据处理工具组
系统 SHALL 提供 master 的 data_clean、data_merge、data_transform、data_aggregate、data_validate、sql_query 六个工具的可执行合同及核心操作，支持表格清洗、连接/拼接、转换、聚合、规则校验和只读查询。

#### Scenario: 清洗后继续聚合
- **WHEN** Agent 读取表格并依次调用 data_clean 和 data_aggregate
- **THEN** 清洗操作和聚合计算应用于实际数据，返回操作摘要、输入输出行数和可核对的结果样例

#### Scenario: 数据连接与校验
- **WHEN** Agent 对两份已授权数据执行 data_merge，继而用 data_validate 检查约束
- **THEN** 系统正确使用左右输入，报告连接与验证结果及失败记录；不会把仅有成功标记当作数据结果

### Requirement: 统一的记录输入与连续交接
数据工具 SHALL 接受有界 inline records、本轮相对 source_path 或已授权 Artifact ID，并对列表、左右输入、命名表映射中的每个文件引用统一验证。工具产生的结果 SHALL 能被下一次调用继续消费。

#### Scenario: 使用上游稳定结果
- **WHEN** 前一工具的完整结果已登记为 Artifact 且 Agent 将其 ID 传给后续数据工具
- **THEN** 系统验证该 ID 的当前访问权限，读取真实记录，再执行后续处理

#### Scenario: 嵌套引用越权
- **WHEN** data_merge 的右侧或 sql_query 某个命名表引用其他 Run 的内部文件或 URI
- **THEN** 整次调用拒绝该越权引用，不跳过它继续执行部分数据

### Requirement: 大结果 spill 与可检视摘要
系统 SHALL 按行数和编码字节阈值，将小结果内联、大结果保存为可持续读取的受控 Artifact，并在 observation 中提供 schema、行列规模、有限预览及 Artifact ID；不得向模型暴露临时 file URI、对象存储键或全部大表。

#### Scenario: 超出单次响应预算
- **WHEN** 数据处理结果超过 spill 阈值或显式请求 force_spill
- **THEN** 完整结果被安全存储并登记，Agent 可用返回的 Artifact ID 继续处理，前端可从既有 Artifact API 访问交付文件

#### Scenario: spill 持久化失败
- **WHEN** 结果超限但持久化或账本登记失败
- **THEN** 工具明确返回失败或可恢复状态，不把短预览伪装成完整结果

### Requirement: SQL 查询限于本轮数据
sql_query SHALL 对提供的受控表格数据执行只读 SELECT 类查询，不连接业务数据库；语句验证与结果行数上限 SHALL 生效。

#### Scenario: 查询两份表格
- **WHEN** Agent 传入两份已授权表格与合法 SELECT JOIN 查询
- **THEN** 系统在隔离的临时数据引擎中返回有界查询结果及所用表信息

#### Scenario: 写入或危险语句
- **WHEN** Agent 提供非只读或多语句 SQL
- **THEN** 工具拒绝执行且不修改任何业务或临时表数据
