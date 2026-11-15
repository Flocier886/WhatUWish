## Context

master 的 `ui/src/components/ActionPanel/WordRenderer.tsx` 使用 `docx-preview`，`TableRenderer.tsx` 使用 `xlsx` 展示工作表、搜索和选格，`PdfRenderer.tsx` 使用 PDF.js 管理页码、缩放和文本层；PPTX 在 `FileList.tsx` 中为下载型文件。本站 5A 已交付这些原文件，现有 `ArtifactContentAccessService`、`preview.kind + preview.schemaVersion`、`HttpArtifactContentDataSource` 和 Reader Registry 只支持 Markdown、HTML、图片、纯文本及 iframe PDF。现有入口必须继续只按 `runId + artifactId` 获取授权内容。

## Goals / Non-Goals

**Goals:** 对照 master 加入 DOCX、XLSX/CSV 和可翻页缩放的 PDF 阅读，复用本站 Artifact 权限、Live/Replay 文件身份和 Reader 生命周期；用真实 5A 产物及浏览器验证。

**Non-Goals:** 不把 PPTX 伪装成在线幻灯片在线播放，不引入第三方在线 Office 服务，不让前端通过扩展名猜测预览类型，不修改 Artifact 原字节或多用户权限模型。

## Decisions

1. 后端在 `ArtifactPreviewPolicy` 增加版本化 `docx/v1` 与 `spreadsheet/v1` 描述，精确核对 MIME、扩展名、可用状态和预览大小；CSV 也归入 `spreadsheet/v1`，但以受控 UTF-8 文本返回。DOCX/XLSX 经受控二进制预览流交给 Reader。产物登记时声明预览 profile，历史无声明文件按现有兼容规则处理。选择后端声明而非前端按文件名推测，是为了维持项目既有 Reader 合同。
2. 复用 master 的 `docx-preview` 和 `xlsx` 解析内核与工作表交互，改为消费本站网关已授权的预览内容；对单个预览设置大小、行列展示预算。Reader 仍提供原文件下载，预览解析失败时在当前文件位置给出失败状态。
3. PDF 沿用本站 `pdf/v1` 二进制内容合同，前端用 master PDF.js 的页面渲染思路替换浏览器 iframe，提供页码、缩放和可选取文本。保留后端的 PDF 签名与大小检查，不将 Java 生成文档重复转为另一份权威文件。
4. 5A 的 PPTX 与 HTML Slides 分开处理：PPTX 保持下载，HTML Slides 保持隔离 HTML Reader。所有新增 Reader 都通过同一个文件卡进入，Live、终态、历史无需再造事件。

## Risks / Trade-offs

- [浏览器解析大 Office 文件占用内存] → 服务端预览大小上限，表格只建立有界行列视图；超限仍可下载。
- [DOCX 与 PDF 页面布局因浏览器字体变化] → 保留原字节下载；预览只作阅读，不宣称与本地 Office 完全一致。
- [缺失或损坏的 Office ZIP、PDF] → 受控端点拒绝不匹配类型，前端局部显示解析错误和下载入口，不影响其他产物。
- [PDF.js worker 或懒加载资源失败] → 使用本项目打包的 worker URL，并让 Reader 显示可重试失败状态。

## Migration Plan

不迁移既有 Artifact 文件。新生成的 DOCX/XLSX/CSV 写入预览 profile；旧文件保持现有仅下载状态。回滚新增 profile 与 Renderer 后，原文件下载仍可用。

## Open Questions

无新的密钥或服务配置。真实中文 DOCX、表格和 PDF 验收使用 5A 已具备的本地文档内核与字体；若本机缺少字体，只记录 PDF 阅读字体差异，不隐藏生成失败。
