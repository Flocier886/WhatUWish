## ADDED Requirements

### Requirement: 正式文件交付
系统 SHALL 将 docgen 生成文件登记为可授权下载、可在 Live 与 Replay 中定位的正式 Artifact，原始字节与文件名、MIME、大小一致。

#### Scenario: 文件生成完成
- **WHEN** Python 在会话工作区生成 PDF、DOCX、PPTX、XLSX、HTML、Markdown 或图表
- **THEN** Java 复核并保存文件，前端通过现有 Artifact API 获取交付状态和下载入口

#### Scenario: 历史回放
- **WHEN** 用户打开该 Run 的历史记录
- **THEN** 文件身份和阅读或下载能力与完成时的投影一致，且不暴露存储路径

### Requirement: 受控阅读
系统 SHALL 仅对后端显式声明且已校验的格式提供内联阅读；无法安全内联的文件仍可下载，并向用户明确显示其阅读状态。

#### Scenario: 预览格式
- **WHEN** 用户打开已声明可预览的 HTML、Markdown、图片或 PDF Artifact
- **THEN** Reader 按版本化 `preview.kind` 使用相应渲染器展示内容

#### Scenario: 不支持内联的格式
- **WHEN** 用户打开尚无版本化预览合同的 Office 文件
- **THEN** Reader 保留文件信息和下载操作，不根据扩展名猜测渲染器
