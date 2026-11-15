## ADDED Requirements

### Requirement: 受控跨格式预览合同

系统 SHALL 以 `preview.kind + preview.schemaVersion` 声明 DOCX、XLSX/CSV 与 PDF 的阅读能力，前端 MUST 只从 Artifact 文件服务读取授权内容，不根据扩展名自行选择 Renderer。

#### Scenario: 可用文件
- **WHEN** 用户打开可预览且未超出预算的 DOCX、XLSX、CSV 或 PDF 产物
- **THEN** Reader 从 `runId + artifactId` 受控入口取得内容，展示对应阅读器，原文件下载仍提供原始字节

#### Scenario: 不可用或超限
- **WHEN** 文件被删除、无权限、类型不匹配或超出预览预算
- **THEN** Reader 显示对应降级状态，不读取内部存储路径，也不伪造可预览内容

### Requirement: Word 与表格在线阅读

Reader SHALL 展示 DOCX 的正文和基本分页；XLSX/CSV SHALL 提供工作表切换、单元格查看及搜索，展示预算不能导致整页失去响应。

#### Scenario: 中文办公产物
- **WHEN** 用户打开由 5A 生成的中文 DOCX 或 XLSX
- **THEN** DOCX 正文及表格单元格可阅读，XLSX 可切换工作表并搜索/选择单元格

#### Scenario: 解析失败
- **WHEN** 受控内容无法由当前格式解析
- **THEN** 仅该 Reader 显示错误及原文件下载入口，其他产物仍可阅读

### Requirement: PDF 页面阅读与格式定位

PDF Reader SHALL 提供页码导航、缩放和可选取文字；PPTX SHALL 保持明确的原文件下载，不宣称具有本站未实现的原生播放；HTML Slides SHALL 沿用独立隔离预览。

#### Scenario: PDF 阅读
- **WHEN** 用户打开 5A 或 5C 生成的 PDF
- **THEN** 能查看实际页面、切换页码、缩放并下载原字节

#### Scenario: 演示文件
- **WHEN** 用户打开 PPTX 或 HTML Slides
- **THEN** PPTX 提供原件下载，HTML Slides 在既有隔离 Reader 中展示，状态文案不混淆两种能力

### Requirement: 会话与历史体验一致

新增阅读器 SHALL 在 Live、终态与历史回放中使用同一 Artifact 身份与预览合同，并在桌面及移动视口可操作。

#### Scenario: 真实交付复核
- **WHEN** 用户从真实 Agent Run 的文件卡打开 DOCX、XLSX/CSV、PDF
- **THEN** 内容、下载、关闭/重开与历史回放行为一致，阅读控件不溢出移动视口
