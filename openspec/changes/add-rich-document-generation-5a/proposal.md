## Why

现有 Report 只能交付 Markdown、HTML 和 HTML Slides，Agent 无法像参照项目一样直接制作正式 PDF、DOCX、PPTX、XLSX 与图表文件。第 5 阶段首先需要把文档生成能力接入既有会话工作区和 Artifact 交付链，保证生成的文件可追踪、下载和回放。

## What Changes

- 搬入参照项目的 docgen 生成内核与八个工具的参数、描述和错误语义：`document_generate`、`slides_generate`、`excel_generator`、`chart_generator`、`checklist_generate`、`template_filler`、`document_template`、`theme_designer`。
- Python 在当前会话工作区生成文件，由 Java 已有的工作区输出服务登记为正式 Artifact；元数据操作仍返回足够的模型观察信息。
- 为 PDF、DOCX、PPTX、XLSX 和 HTML 制定阅读、下载、Live 与 Replay 的交付合同；格式无法安全内联时明确显示下载状态，不把文件生成等同于已可阅读。
- 对照真实任务验证文档、演示文稿、表格、图表、模板与主题，记录外部依赖、失败和未验证分支。

## Capabilities

### New Capabilities

- `rich-document-generation`: Agent 使用参照项目的文档、幻灯片、Excel、图表、清单、模板和主题工具生成正式文件，并获得可用于下一步推理的结果。
- `rich-document-delivery`: 生成文件经 Artifact Ledger 进入统一交付区，具备授权下载、适用格式的阅读及 Live/Replay 一致性。

### Modified Capabilities

无。

## Impact

涉及 Python 文档生成包和工作区执行路由、Java 工具目录与 Artifact 输出持久化、前端 Artifact Reader、Python 依赖和端到端验收。Canvas/GenUI 作为第 5 阶段后续独立变更，依赖本次文件交付基础，不在此变更冒充完成。
