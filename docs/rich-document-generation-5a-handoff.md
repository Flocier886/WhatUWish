# 5A 正式文档生成交接（2026-11-12）

OpenSpec：`add-rich-document-generation-5a`，实施任务 8/8。本地开发验收已完成，用户最终审核与提交另计。

## 已验证的完成事实

- 对照 master 的八个 docgen 工具和 Python 生成内核，接入文档、幻灯片、Excel、图表、清单、模板填充、文档模板和主题。输出写入会话 `outputs/`，Java 复核并登记 Artifact，模型观察包含文件身份与生成信息。
- Python `test_docgen_stage5.py` 六项通过，真实中文样例覆盖 PDF、DOCX、HTML、Markdown、PPTX、XLSX、PNG 图表及清单；检查了文件签名、结构解析、中文正文、表格单元格、图片和模板/主题动作。越界路径和缺少模板变量的失败不声明输出。Java `DocGenMaterialToolTest` 覆盖 PDF 预览描述与越界输入。
- 真实 Agent Run `9a1fd3fc-e022-484d-87ba-52fbf76ba038` 依次调用 `document_generate`、`slides_generate`、`excel_generator` 生成 PDF/DOCX/PPTX/XLSX；Run `c704df8a-5a97-4c0c-ae96-7374c0dc4af7` 依次生成 HTML/Markdown/PNG 图表/Markdown 清单。八个 Artifact 的 metadata 为 AVAILABLE、download HTTP 200，下载与工作区原文件逐一 SHA-256 相等。PDF、HTML、Markdown、PNG 的 preview HTTP 200；DOCX/PPTX/XLSX 的 `previewSupported=false`，仅下载。各文件头与格式匹配：PDF `%PDF`、Office ZIP `PK`、PNG 文件签名、HTML/Markdown UTF-8。
- `docgen-delivery-real.spec.ts` 用真实历史会话在 Edge 桌面和移动端检查八个下载入口，并分别检查 PDF、HTML、Markdown、PNG Reader；四组共 8 个浏览器用例通过。此前真实 Agent PDF Run `e9135779-3425-4b59-b690-226ee62d1c91` 也成功生成 Artifact `7f9f6c775924415daf003a4469e769a3`。
- 真实 Agent Run `abe558b0-fa83-4fae-b021-631dcddf78a4` 依次创建 document 主题、保存含必填变量的模板、用模板生成 Markdown、用主题生成 HTML；Replay 四次工具结果均为 SUCCEEDED，前两次无虚假 Artifact，后两次分别登记 `fb3685b91b7040dabcdc4d79e7969875` 和 `65a4aa2ee9b647a0ade838a0e2eef114`。模型观察包含真实变量、颜色和文件 ID；模板内部路径已隐藏。SSE 终态包含两个 ID，Replay 与 HTTP 文件服务可恢复。Python 六项测试、Java `DocGenMaterialToolTest` 与 `CanvasPublishingTest` 定向回归通过。

## 本阶段尚未完成及完成条件

- 实施任务无剩余。用户代码审核、最终验收、提交、推送和 OpenSpec 归档尚未进行。Office 文件没有在线正文预览；当前合同明确显示仅可下载。

## 阶段外问题

- 5C GenUI 组件树、交互、PDF/DOCX 导出和 5D 跨格式体验单独立项。现有 Office Reader 的仅下载行为是设计现状；若后续要求在线预览，应以独立预览合同实施。

## 已修复且不重复挂账的中间故障

- 文档资源引用曾与本站工作区路径合同不匹配；已把相对图片、模板 include 和数据文件限制在授权工作区并补测试。最初用系统 Python 跑测试缺少 `loguru`，改用项目 `.venv` 后六项通过；Maven 参数在 PowerShell 中被误分割，改为引号包裹后通过。这些是测试环境和命令问题。
- 初次浏览器用例按工作台侧栏定位预览，实际点击文件卡的预览图标会打开 Reader 弹窗；按真实交互修正定位器后桌面和移动端通过。Markdown 文档存在两个同名标题，测试改为验证首个可见标题。
