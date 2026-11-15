## Why

5A 已能生成 DOCX、XLSX、PPTX 等正式文件，但本站 Reader 对 Office 文件仍只显示下载入口，PDF 也只依赖浏览器内嵌预览。master 已提供 Word、表格和可翻页缩放的 PDF 阅读体验；第 5 阶段收尾需要让用户在交付区直接检查实际内容。

## What Changes

- 在现有 Artifact 文件服务中声明 DOCX、XLSX、CSV 的版本化预览形态，沿用 `runId + artifactId` 授权读取和大小预算；不改变原文件下载。
- 搬入并适配 master 的 Word 阅读、表格工作表/搜索/选格和 PDF 页面阅读能力，在会话文件卡、工作台与历史回放使用同一 Reader。
- 明确 PPTX 当前是可下载的正式文件，原生幻灯片在线播放不在 master 这条文件预览链中；HTML Slides 继续使用已有隔离 Reader。
- 对真实生成文件执行桌面/移动端阅读、下载和失效降级验收，核对各格式预览与原字节下载的一致性。

## Capabilities

### New Capabilities

- `cross-format-artifact-reader`: 受控 DOCX、XLSX/CSV、PDF 内容阅读和跨运行交付体验。

### Modified Capabilities

无。

## Impact

Java Artifact Preview 描述、类型策略和流式文件服务；React Artifact Reader Registry、Word/Sheet/PDF Renderer 与网关；前端 `docx-preview`、`xlsx`、`pdfjs-dist` 依赖。沿用现有本地单用户文件会话和 Artifact Ledger，不需要新的 API Key。
