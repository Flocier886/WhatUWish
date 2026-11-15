## ADDED Requirements

### Requirement: GenUI PDF 与 DOCX 导出

系统 SHALL 允许用户把当前 GenUI 树按 `document` 或 `deck` 模式导出为 PDF 和 DOCX；服务端 MUST 对提交的树重新执行与发布工具相同的 schema 校验。

#### Scenario: 成功导出
- **WHEN** 用户在 GenUI 画布中请求 PDF 或 DOCX 导出
- **THEN** 浏览器收到正确媒体类型与文件名的可下载原始字节，文档包含树中的中文文本和结构信息

#### Scenario: 非法导出
- **WHEN** 提交树不合法、过大或不属于当前可访问会话
- **THEN** 服务端拒绝导出，不返回伪装为文件的错误正文

### Requirement: 导出与文件交付定位

GenUI 导出 SHALL 是当前树的阅读快照，HTML 页面原文件交付 SHALL 继续由 5B 的 `canvas_publish` 完成。前端 SHALL 清楚区分当前树导出与已登记 Artifact 的下载。

#### Scenario: 用户选择导出
- **WHEN** 用户查看包含交互控件的 GenUI
- **THEN** 可选择 PDF/DOCX 内容快照；页面交互不会被宣称在离线文件中继续运行
