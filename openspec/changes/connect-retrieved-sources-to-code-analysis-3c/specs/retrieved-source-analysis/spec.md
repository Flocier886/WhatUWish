## ADDED Requirements

### Requirement: 检索来源显式进入代码分析
系统 SHALL 允许 `code_execution` 与 `code_interpreter` 通过 Artifact ID 显式选择当前会话可见、未删除的 `web_fetch` 网页正文和 DeepSearch 来源包，并将其作为受控工作区输入交给现有沙箱。

#### Scenario: 网页来源进入单次执行
- **WHEN** Agent 用同会话 `web_page/source` Artifact ID 调用 `code_execution`
- **THEN** 系统物化正文并向沙箱授权对应相对路径，输出沿现有 Artifact 链交付

#### Scenario: DeepSearch 来源包进入多步分析
- **WHEN** Agent 用同会话 `research_source_package/output` Artifact ID 调用 `code_interpreter`
- **THEN** 多步分析能读取来源包，工具调用、来源 ID、分析过程与最终文件可在既有账本和回放中关联

#### Scenario: DeepSearch 来源包 ID 可供模型使用
- **WHEN** DeepSearch 已交付来源材料包
- **THEN** Agent 的终态 observation 包含该包的 Artifact ID 和代码分析参数提示

#### Scenario: 来源不可用
- **WHEN** ID 属于其他会话、已删除、不可见、类型不符、过大或内容不可读取
- **THEN** 系统拒绝调用且不启动代码分析

### Requirement: 网页正文按 ID 读取
系统 SHALL 允许 Agent 按 Artifact ID 分段读取同会话可见、未删除且满足文本大小限制的 `web_fetch` 网页来源，不向模型公开内部存储定位信息。

#### Scenario: 读取已抓取网页
- **WHEN** Agent 以 `web_fetch` 返回的 Artifact ID 调用 `artifact_read`
- **THEN** 系统返回限长正文片段，并保留最终 URL 与 Artifact ID 供引用

#### Scenario: 非法来源读取
- **WHEN** Artifact 不属于当前会话、已删除、不可见或不是受支持的文本来源
- **THEN** 系统拒绝正文读取

### Requirement: 来源交接只公开业务事实
系统 SHALL 在 `web_fetch` 的模型 observation 和公开结构结果中提供 Artifact ID、最终 URL、标题与摘要，不提供 `storageKey`、`storageType` 或宿主路径。

#### Scenario: 抓取成功
- **WHEN** `web_fetch` 成功保存网页正文
- **THEN** Agent 得到可用于 `artifact_read` 和代码分析的 Artifact ID，内部 locator 只留在 Artifact descriptor
