# 5D 跨格式 Artifact Reader 交接（2026-11-12）

OpenSpec：`add-cross-format-artifact-reader-5d`，实施任务 10/10。本记录为本地开发验收；用户最终审核、提交、推送和归档另计。

## master 源码对照

- `ui/src/components/ActionPanel/WordRenderer.tsx` 用 `docx-preview` 的 `renderAsync`，启用分页、页眉页脚、脚注和尾注；本站沿用解析参数，从受控 Artifact 预览获取字节。
- `TableRenderer.tsx` 用 `xlsx` 解析 XLSX/CSV，工作表切换、搜索、选格、单元格值与有限行列；本站保留交互，Reader 的格式从后端声明的内容 MIME 决定。
- `PdfRenderer.tsx` 用 `pdfjs-dist` 的 canvas 和文本层、页码与缩放；本站复用内核，改为每次按页渲染以控制长文档内存。
- `ActionView/FileList.tsx` 对 PPT/PPTX 给出下载和 HTML 演示页提示。本站 PPTX 保持下载型交付，HTML Slides 使用现有隔离 Reader。
- master 依赖 `docx-preview ^0.4.0`、`xlsx ^0.18.5`、`pdfjs-dist ^6.2.108`。本站预览和下载均继续通过 `runId + artifactId` 文件服务，不接入 master 的裸文件 URL。

## 已验证的完成事实

- 5C 最新改动的前端构建通过；Edge 桌面与移动端 4 个真实 GenUI 用例通过，含新增的播放/暂停操作。
- 后端新增显式 `docx/v1`、`spreadsheet/v1` 预览合同。5A 工具输出和工作区登记均按格式签名、UTF-8 和大小预算声明；文件服务仍用 `runId + artifactId` 授权，DOCX/XLSX 按原字节流、CSV 按受控 UTF-8 文本读取。DOCX/XLSX 上限 10 MiB、CSV 2 MiB；超限或类型不符可下载但不预览。
- 前端沿 Registry 增加 Word、工作表和 PDF.js Reader：Word 分页及页眉页脚等按 master 参数渲染；XLSX/CSV 提供工作表切换、搜索、选格、80 行分页及 2000 行/80 列展示上限；PDF 支持页码、缩放、Canvas 页面与可选取文本。窄屏 Word 纸张按容器缩放，页面完整入镜。PPTX 文案明确只下载，HTML Slides 保留隔离预览。
- 真实 Agent Run `77bb1386-6999-4db2-ae29-87ddf4d7c6dc` 成功调用 `document_generate` 和 `excel_generator`，生成中文 DOCX `b3aff2e16c704a28b128ff0be86ee489` 与双工作表 XLSX `ad97d5c93cf245e894b2be444f7035d4`。Run `4fd5ff2f-82e6-4adc-b51a-78b66425f146` 生成两页中文 PDF `49ed3acc5b82499b9437810fcfb1cefd`，并以 `workspace_write`/`workspace_register` 交付 CSV `33a310bb-1830-3490-b601-820aeec80f65`。四个 Artifact 的 metadata、preview、download 均可访问，预览和下载的 SHA-256 分别与工作区原文件一致；跨 Run 误用 ID 返回 404。
- `artifact-reader-5d-real.spec.ts` 用上述真实历史会话在 Edge 桌面 1440×900、移动 390×844 共 12 例通过：DOCX 中文正文与关闭重开、XLSX 工作表切换/搜索/选格、PDF 两页导航/缩放/文本层/非空画布、CSV 选格、原文件下载，以及损坏 PDF/DOCX/XLSX 时当前 Reader 局部降级。Word、表格、PDF 双视口截图位于 `frontend/test-results/5d-*.png`，手机 Word 截图复核页面完整入镜。
- Java 定向 24 项、前端 Artifact 定向 37 项（含 PPTX/HTML Slides 文案）通过；前端构建和 `openspec validate add-cross-format-artifact-reader-5d --strict` 通过。Java 覆盖 MIME/扩展名、签名、大小、缺失、跨 Run、无权限、删除及文件服务响应。

## 本阶段尚未完成及完成条件

- 实施任务无剩余。用户仍需审核整体阅读体验并决定最终验收；当前分支第 5 阶段改动未提交、推送或归档。旧 5A Run 的 Office 文件当时明确登记为仅下载，未把旧记录自动升级为可预览；本阶段验收使用新 Run。

## 阶段外问题

- 第 5 阶段整体产品大测试仍应从 `docs/stage-5-master-capability-inventory.md` 的 5A-5D 清单出发，以多工具组合任务检查生成质量、复杂排版、画布交互、Live/Replay、跨格式阅读与错误恢复。当前本地验收是代表性路径，不等同用户最终产品验收。
- 上线前需处理表格解析依赖风险：与 master 同版的 npm `xlsx 0.18.5` 被 `npm audit --omit=dev` 标记为 high，涉及 GHSA-4r6h-8v6p-xvw6（prototype pollution）和 GHSA-5pgg-2g8v-p4x9（ReDoS），npm 当前无直接修复版本。现有 10 MiB 预览上限和有界展示只能限制资源规模，不能证明恶意文件解析安全；正式开放不可信文件预览前，应核对 SheetJS 官方分发版本或更换维护中的解析依赖并重跑安全与功能验收。
- 真实 CSV Run 曾调用 `bash`，但代码执行服务当前未启用，Agent 改用 `workspace_write`/`workspace_register` 交付；该故障不影响 5D Reader，却提示后续组合测试要把 `bash` 工具运行前提单列。PDF.js、docx-preview、xlsx 增加前端包体积；依赖以懒加载引入 Reader，生产构建报告大 chunk 警告，后续可在整体性能测试中衡量。

## 已修复且不应重复挂账的中间故障

- Playwright 自带 Chromium 在本机缺失；改用已安装的 Edge 后，5C 用例实际运行并通过。
- Java 第一次重打包因正在运行的 8091 JAR 文件占用失败；停止本地服务后打包成功并重启。首次新 Run 中 Java/Python 桥接令牌缺失，两工具被认证拒绝；为两个本地进程设置相同临时环境令牌后，重新运行并真实交付 DOCX/XLSX。令牌未写入仓库文件。
- Word 初次手机截图出现纸张被右侧裁切；增加窄视口整页缩放后重新截图及用例通过。初次 CSV 哈希脚本把文本响应直接传给 byte[] 哈希 API 产生假阴性，按 UTF-8 字节复核后预览/下载均匹配。PDF.js 类型检查曾因不存在的 `destroy()` 失败，改用其 `cleanup()` 后构建通过。
