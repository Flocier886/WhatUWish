## 1. 迁入基线与配置准备

- [x] 1.1 建立 master 图片生成迁入核对清单，逐项列出 `image_generation.py`、`ImageGenerationRequest`、`/image_generation` 路由、Python 测试及工作台文件中必须保留的核心函数、分支和行为。
- [x] 1.2 审计 master 图片模块的直接依赖、旧文件服务 URL、环境变量和前端直连模型配置，标注哪些属于可整体迁入核心、哪些必须替换为本项目 Adapter，禁止在未记录原因的情况下自行缩减核心分支。
- [x] 1.3 在 Python 统一配置加载链中新增非敏感图片生成配置段及环境覆盖映射，支持模型 endpoint、模型名、请求/读取超时和输出限制；确保私有 key 不写入版本控制或前端。
- [x] 1.4 为 Image Rich Tool 创建独立模块目录、命名约定和版本化协议常量，保持与 `deepsearch`、`report`、`artifact`、`ledger/service/replay/rich` 的职责边界一致。

## 2. Python 图片生成核心整体迁入与 Artifact 适配

- [x] 2.1 迁入 master `ImageGenerationRequest` 的字段校验、模式/参考图/遮罩规范化和长任务参数语义，并映射到本项目 Image 私有 Start Request。
- [x] 2.2 整体迁入 master 文生图请求构建、Responses primary、legacy images fallback、chat fallback、OpenAI-compatible header/base URL 规范化和响应失败处理，不以新写的简化请求替代现有分支。
- [x] 2.3 整体迁入 master 单图 native edits、带遮罩 multipart、多图/遮罩 Responses 与 chat 多模态输入构建，以及遮罩区域指令语义；将参考图读取收敛到本项目受控 Image Artifact Reader Adapter。
- [x] 2.4 整体迁入 master 的多响应结构图片抽取、Data URL/Base64 规范化、URL 图片下载、MIME/扩展名推断、去重、输出文件名处理和 raw response 大图片脱敏逻辑。
- [x] 2.5 实现 Image Artifact 输入/输出 Adapter：Python 只读取 Java 已授权 descriptor；生成图片使用现有 Artifact Storage `persist_bytes` 或等价正式接口固化为图片 Artifact descriptor，不保留旧文件服务 URL 或本地路径作为公开结果。
- [x] 2.6 新增 Image Python Service、稳定事件 Publisher、result/descriptor 模型和 `/api/v1/rich-tools/image-generation/stream` 路由；发送 inputs、generation、每张 artifact、completed/failed 的独立版本化 SSE。
- [x] 2.7 迁入并调整 master Python 图片测试，补充本项目 Adapter、事件顺序、输入授权 descriptor、输出 Artifact descriptor、脱敏和缺失配置测试，确保核心分支和 master 行为逐项可验证。

## 3. Java Rich Tool、输入授权与专属执行投影

- [x] 3.1 新增 `image_generation_execution`、`image_generation_execution_input_artifact` SQL 脚本，包含中文表/字段注释、索引、reference/mask 输入角色、有序输入关联和必要的状态/时间字段。
- [x] 3.2 创建 Java Image Rich Tool 请求、结果、Artifact、稳定事件 DTO 与 `HttpImageGenerationStreamClient`；校验 schema、executionId、eventId、连续 sequence、阶段/状态、终态和每张图片的受控 descriptor。
- [x] 3.3 实现 `ImageGenerationInputArtifactResolver`，限制 Agent 输入到当前 Run/session 的可见、未删除、受支持图片 Artifact，并校验 MIME、数量、大小、reference/mask 顺序和私有 locator 完整性。
- [x] 3.4 实现 `ImageGenerationRuntimeFactService`，复用 `RichRuntimeProgressRecordingService` 先写运行事实、登记每张输出 Artifact、提交后发布 Live，并维护专属 Image execution 与 input 关联投影。
- [x] 3.5 实现 `ImageGenerationTool` 与默认工具装配，定义对模型可见的参数描述、当前 Run 图片 Artifact 默认/显式选择和受控 observation；禁止图片正文、上游 URL、raw response 与 locator 流入 observation。
- [x] 3.6 实现 MySQL DAO/PO/Mapper/Repository 与 InMemory Repository，覆盖专属 execution 及输入关联的创建、更新、幂等和查询需求。
- [x] 3.7 实现 `ImageGenerationRuntimeReplayProjector` 并注册到 Rich Replay Registry，仅从已提交 image stage 事实以 `image.progress.v1` 白名单恢复 History，不回放 Base64、URL、prompt 或 locator。
- [x] 3.8 增加 Java 定向测试：请求/输入校验、SSE 协议拒绝、每张 Artifact 登记、事务后 Live、成功/失败 observation、执行投影与 Replay 安全降级。

## 4. Artifact 图片预览合同与文件服务

- [x] 4.1 扩展 Java `ArtifactPreviewDescriptor` 和 `ArtifactPreviewPolicy`，增加精确 `image/v1` descriptor、受控 raster MIME 白名单和大小/可访问状态判定；SVG 仅在完成独立安全判断后才允许预览。
- [x] 4.2 扩展 Artifact metadata、Live `ARTIFACT_CREATED`、最终 fileList 与 Replay 的统一投影，使 Image Artifact 复用同一 preview/capability 规则且不暴露 storage 字段。
- [x] 4.3 将 Artifact Content Access / Controller 的 preview 从纯文本返回扩展为 descriptor 驱动的文本或二进制内容响应，图片 preview 返回准确 MIME 的受控流；保持 download 流式传输及每次动作重新鉴权/inspect。
- [x] 4.4 补齐后端文件服务定向测试：图片 metadata、preview、download、错误 Run、软删除、物理缺失、未知 descriptor、公开响应敏感字段审计与既有 Markdown/HTML 回归。

## 5. 前端图片 Renderer 与 Rich Runtime 展示

- [x] 5.1 将 Artifact Content Gateway 与 preview 状态模型从纯文本扩展为安全的文本/二进制 preview result，确保 Abort、竞态拒绝、Object URL 创建与关闭/切换/卸载释放完整。
- [x] 5.2 新增通用 `ImageArtifactRenderer` 并在 Registry 精确注册 `image/v1`；复用现有 Reader、文件卡、下载和不可访问状态，不依据工具名、文件名或 MIME 猜测 Renderer。
- [x] 5.3 扩展 Runtime Event 类型、reducer、presentation adapter 和运行过程文案，展示 Image 的输入解析、生成中、逐张图片交付、完成/失败稳定阶段，但不持久化或渲染图片 Base64、上游 URL、prompt/locator。
- [x] 5.4 编写前端定向测试：image/v1 精确匹配、Blob/Object URL 清理、未知版本 fail closed、Live/History 文件卡一致性、图片预览下载和敏感字段不入状态。

## 6. 图片生成工作台迁入与统一 Run 接入

- [x] 6.1 审计 master `WorkspaceImageGeneration` 的页面、types、session、editor、batch、history 与 service 文件，逐项迁入参考图队列、尺寸读取、Canvas 遮罩、擦除/清空、红色合成图、批处理和画廊交互，移除浏览器 API Key/Base URL/direct-chat 调试路径。
- [x] 6.2 设计并实现工作台受控上传入口：为每次工作台执行建立/使用 Run，将参考图和遮罩图登记为有序 input Artifact；浏览器只在上传动作期间传输文件，不将 Data URL 作为长期运行、历史或文件访问身份。
- [x] 6.3 将工作台文生图、图生图和批量图生图接入同一 Java Image Rich Tool，固定“一次提交一个 Run/Execution、多张结果为有序 output Artifact”的历史语义，并支持单项失败不丢弃已提交结果。
- [x] 6.4 将工作台结果画廊、过程、文件卡、Reader、下载与分页历史改为消费 Runtime Event、Artifact API、Image execution 与 Replay；不读取上游 URL、旧 output 表或 localStorage 历史。
- [x] 6.5 补充工作台组件、编辑器、批处理、上传、服务端历史 DTO 与页面导航的定向测试，覆盖文生图、遮罩编辑、部分失败、刷新后历史和无模型密钥行为。

## 7. 回归、真实验收与阶段交接

- [x] 7.1 执行 Python Image 定向测试、Java Image/Artifact/Replay 定向测试、前端 Renderer/Runtime/工作台定向测试、前端 lint/build、必要模块构建、`git diff --check` 和 OpenSpec strict validate。
- [x] 7.2 在真实服务端配置下完成 Java Agent 文生图闭环，验证长任务预算、稳定阶段、Artifact 保存、metadata、图片 preview、download、Live、History Replay、公开字段脱敏和受控 observation。
- [x] 7.3 在真实服务端配置下完成工作台文生图、单图图生图、遮罩编辑和多图输出/批处理验收，记录实际支持的上游接口与 fallback 能力矩阵；不得为测试缩小生产 timeout、输出数或 Artifact 预算。
  - 执行审查记录（2026-08-29）：工作台真实 SSE 的 `TOOL_STARTED.association` 当前为 `ORPHAN`。它不影响已验证的 input Artifact、Python 调用、稳定过程事实或 Replay，但工作台并非 ReAct 原生 tool call；本阶段验收完成并经用户代码审核后，再决定是否调整为更清晰的正式工作台执行关联语义，当前不擅自扩展改动范围。
- [x] 7.4 验收软删除/物理不可用图片的 Live/History/Reader 降级、断开后 Replay、未知 renderer 版本和敏感字段零泄露。
- [x] 7.5 编写 `docs/image-generation-rich-tool-release-handoff.md`，分开记录已验证完成事实、本阶段未完成项及完成条件、范围外问题、已修复中间故障、数据库部署前提、真实验收标识和后续建议；更新项目交接入口引用。
