## Context

master 的 Java `AbstractDocGenTool` 通过八个 `/v1/tool/*` 端点调用 `reactor_tool.docgen`，生成后上传到其文件服务。本站已有 `MaterialTool`、会话工作区、`WorkspaceOutputPersistence`、Artifact Ledger 和 Reader；Report 的 HTML Slides 不等于 PPTX。直接照搬 master 的 URL 上传会绕过本站的 Artifact 合同。

## Goals / Non-Goals

**Goals:** 保留 master 的生成器、八个工具描述和参数；在本站会话工作区运行，交付正式 Artifact；让模型看到文件 ID、格式、统计和警告；使可预览格式与下载、Live/Replay 一致。

**Non-Goals:** 本变更不把 Report 改成 docgen，不实现 Canvas 的 UI Tree/JSON Patch，也不引入新的文件服务或通用渲染框架。

## Decisions

1. 机械搬入 `reactor_tool.docgen` 核心与 docgen service，调整包导入和输出目录。沿用原生成器对 Markdown、blocks、主题、清单、图表、模板的处理；不重写格式算法。
2. 八个工具用本站已存在的 `MaterialTool` 合同装配。Java 注入当前会话工作区，Python 将输出放在 `outputs/`，Java 在成功后复核字节并写 Artifact。master 原上传函数仅在此适配为返回本地文件事实。模型参数不能指定宿主绝对路径、存储 key 或任意 URL 作为输出。
3. 模板和主题的元数据操作保持 master 的动作语义，但返回信息要从内部路径中脱敏。文件生成动作仍进入输出扫描与登记。单用户开发期的模板/主题目录沿用 master 本地持久目录；上线多用户隔离另立项。
4. PDF 使用受控二进制预览；DOCX/PPTX/XLSX 先保证文件可下载，并评估基于已有解析内核的后端预览描述，不由前端根据扩展名猜格式。最终前端只按照 `preview.kind + schemaVersion` 选择 Renderer。

## Risks / Trade-offs

- [Python 依赖与系统字体缺失] → 明确新增依赖，做中文样例生成与版式检查；缺字体时记录可部署条件。
- [旧内核接受图片 URL、模板 URL 或合并文件路径] → 仅允许经过本站工作区授权的来源进入生成器；涉及外部 URL 的分支单独核对，不静默声称已支持。
- [生成结果超出工作区输出预算] → 继续沿用 Java 的 32 MiB 单文件、64 MiB 本轮预算，失败时不登记半成品。
- [PDF 阅读与 Office 阅读不一致] → 交接中逐格式写明实际可读、仅可下载或待实现状态，不能用下载按钮冒充阅读能力。

## Migration Plan

新增 Python 包和依赖；启用会话工作区时注册八个工具。原 Report 和已有 Artifact 不迁移。回滚时停用新工具目录即可，既有 Artifact 仍由原文件服务读取。

## Open Questions

Canvas/GenUI 的发布、交互、导出与 Live/Replay 在 5B 单独立项；部署时系统字体和 PDF 渲染库是否齐备须真实测试确认。
