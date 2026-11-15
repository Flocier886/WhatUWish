## ADDED Requirements

### Requirement: 文档生成工具能力
系统 SHALL 向有会话工作区的 Agent 提供 `document_generate`、`slides_generate`、`excel_generator`、`chart_generator`、`checklist_generate`、`template_filler`、`document_template`、`theme_designer`，并保持 master 对应工具的主要参数、生成格式与动作语义。

#### Scenario: 生成正式文件
- **WHEN** Agent 提供合法的 Markdown、结构化 blocks、幻灯片、表格、图表或清单参数
- **THEN** 系统生成与所选工具和格式对应的真实文件，返回文件身份、格式、统计与警告

#### Scenario: 模板与主题管理
- **WHEN** Agent 列出、保存、读取、预览或生成模板，或创建、保存、读取、列出、删除主题
- **THEN** 系统按 master 的动作语义返回可供下一步决策的元数据，生成动作另交付文件

### Requirement: 工作区生成边界
系统 MUST 将新文件写入当前会话工作区 `outputs/` 并拒绝未经授权的输出路径和存储定位参数。

#### Scenario: 越界输出
- **WHEN** 参数尝试写宿主绝对路径、父目录或内部存储键
- **THEN** 工具返回明确失败且不登记 Artifact

### Requirement: 模型观察与失败
系统 SHALL 让模型看到生成文件的 Artifact ID、同轮可用路径、格式、统计、警告和明确错误；内部宿主路径与凭据不得进入观察。

#### Scenario: 生成失败
- **WHEN** 输入格式错误、依赖缺失或渲染失败
- **THEN** Agent 收到可判断原因的失败观察，前端不会出现虚假的成功文件
