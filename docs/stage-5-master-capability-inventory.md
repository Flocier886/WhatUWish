# 第 5 阶段源码对照与实施顺序

记录日期：2026-11-12。参照项目：`D:/JavaStudy/ai-agent-master-02/ai-agent-master`。本表记录源码入口和待验收范围，不代表代码或产品已经完成。

| 能力 | master 源码事实 | 本站现状与动作 |
| --- | --- | --- |
| 正式文档 | Java `common/docgen/DocumentGenerateTool`，Python `docgen/markdown.py`、`model.py`、`renderers/pdf.py`、`docx.py`、`html.py` | Report 仅 Markdown/HTML/HTML Slides；5A 搬生成内核、工具契约并登记 Artifact，验证 PDF/DOCX/HTML/Markdown。 |
| 幻灯片与表格 | `SlidesGenerateTool`、`ExcelGeneratorTool`；Python `renderers/pptx.py`、`service.py` 的 `generate_excel` | 本站尚无正式 PPTX/XLSX 生成；5A 接入并验文件原字节、下载与阅读状态。 |
| 图表和清单 | `ChartGeneratorTool`、`ChecklistGenerateTool`；Python `tool/docgen/chart_generator.py`、`docgen/checklist.py` | 本站可用代码分析生成图片，但没有同名独立工具；5A 搬参数、主题和生成逻辑。 |
| 模板和主题 | `TemplateFillerTool`、`DocumentTemplateTool`、`ThemeDesignerTool`；Python `docgen/templates.py`、`themes.py`、`theming.py` | 本站未装配；5A 按 master 动作语义接入并核对持久目录、预览与生成。 |
| 文件交付 | master `AbstractDocGenTool` 读 Python `fileInfo` 并向其文件服务登记 | 本站有会话工作区、Java 输出复核、Artifact Ledger、受控下载、Live/Replay。5A 使用本站正式合同，逐格式验证 Reader。 |
| Canvas HTML 发布 | Java `common/canvas/GetHtmlCanvasGuideTool`、`CanvasPublishTool`、`HtmlPreviewSanitizer`；前端发布预览 | 本站无画布发布工具；5B 单独立项，沿 master HTML 指南、预览清洗、发布和导出流程适配。 |
| GenUI 状态与交互 | Java `GetGenuiGuideTool`、`ListUiComponentsTool`、`EmitUiTreeTool`、`EmitUiPatchTool`、`GenUiSchema`、`GenUiExportService`；前端 `ui/src/components/genui/` 和 JSON Patch 状态 | 本站无 UI Tree/Patch 事件和 Renderer；5C 单独立项，按 master 组件清单、动作桥、Live/Replay 和导出能力逐项核对。 |
| 画布导出 | master `GenUiPdfExporter`、`GenUiDocxExporter`、HTML 发布服务 | 5B/5C 随画布能力完成 PDF/DOCX/HTML 导出，不能只显示静态预览。 |

顺序：5A 文档生成与文件交付 → 5B HTML Canvas 发布、预览和导出 → 5C GenUI Tree/Patch、交互组件及导出 → 5D 跨格式 Reader 与产品体验收口。5D 是对前面能力的完整性检查，不代替各小阶段的真实阅读与下载验证。每个小阶段独立 OpenSpec、实施和交接；是否最终验收由用户审核决定。

配置前提：5A 主要是本地 Python 库、字体和已有 Java/Python/Artifact 配置，原则上不需要新的外部 API Key。Canvas/GenUI 若代码核对发现外部依赖，后续规格明确列出，不静默跳过。
