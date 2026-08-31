# master 图片生成核心迁入核对清单

本清单是 `add-image-generation-rich-tool` 的实施约束。Python 实现以
`D:\JavaStudy\ai-agent-master\reactor-tool\reactor_tool\tool\image_generation.py`
为主基线，不能将下列核心行为改写为仅能覆盖部分场景的新实现。

| master 文件 / 区段 | 必须保留的核心行为 | 本项目唯一允许的适配边缘 |
| --- | --- | --- |
| `image_generation.py: GeneratedImage` | 统一容纳 data URL 或远程 URL 的生成结果 | 保持类型名称与字段语义 |
| `resolve_generation_mode` | 显式 `images/edits` 优先、参考图存在时自动 edits | Request 模型改为本项目私有 Artifact 输入 |
| `extract_generated_images` 与文本/内容 parts 解析 | Responses、legacy `data`、chat `choices`、Markdown URL、data URL、纯 Base64 的结果提取及去重 | 不改变抽取优先级，仅替换日志实现 |
| `generate_images` | 输入校验、独立模型配置、主请求/回退、无图失败、文件物化、摘要与 raw response 脱敏 | 读取统一 YAML 配置；输出改为 Artifact descriptor |
| `_build_generation_requests` | 文生图 Responses -> `/images/generations`，单图 edits -> `/images/edits` -> chat，多图 edits -> Responses -> chat 的完整分支 | 不裁剪 endpoint 或 fallback |
| `_build_native_edit_request` | multipart 图/可选 mask、`response_format=b64_json` | 引用图片由 Artifact Reader 提供 bytes |
| `_build_edit_contents` | 单图、多图、遮罩三种指令及顺序化多模态内容 | 不改写遮罩语义或输入顺序 |
| `_execute_generation_request` / `_post_generation_request` | 请求异常 fallback、404/405/501 fallback、JSON/multipart headers 与错误截断 | 复用本项目 OpenAI-compatible header/base URL helper |
| `_upload_generated_images` / `_materialize_generated_image` | data URL/URL 图片物化、多文件命名、MIME/扩展名推断 | `upload_file_by_path` 改为 `persist_bytes`，不生成旧文件 URL |
| `_reference_to_*` | data URL、远程/本地引用统一读为 bytes/data URL | 只允许 `artifact://<id>` 由 Artifact Reader Adapter 读取；不接受任意本地路径或外部 URL 作为正式 Rich Tool 输入 |
| `_sanitize_raw_response` | 大 data URL/Base64 仅保留长度说明 | 原样保留，且 Java 进一步禁止透传 raw response |
| `protocal.py: ImageGenerationRequest` | request、prompt、mode、file/mask、文件名、size、n、timeout 的校验与归一化 | 删除浏览器传入 baseUrl/apiKey/model；模型只读服务端配置 |
| `api/tool.py: post_image_generation` | 同步执行与 SSE 事件的语义 | 改为本项目 `/api/v1/rich-tools/image-generation/stream` 版本化协议 |
| `tests/test_image_generation*.py` | 核心请求形态、fallback、抽取、脱敏和路由契约的覆盖方向 | 更新为 Artifact 输入/输出和本项目 SSE 合同 |
| `ui/WorkspaceImageGeneration/*` | 参考图队列、Canvas mask、批量计划、会话、画廊、历史交互 | 后续仅移除浏览器密钥/直连模型/旧 URL，接入 Run、Artifact、Runtime Event |

## 不迁入的 master 外围实现

- 旧 `FILE_SERVER_URL` 相对文件名拼接与 `upload_file_by_path` URL 返回；
- Java `tool_output_image_generation`、`ossUrl/domainUrl/previewUrl/downloadUrl` 的持久化模型；
- 前端 localStorage 中的 API Key、Base URL 与 direct chat 调试模式；
- 基于上游 URL 的历史恢复。

这些条目必须由本项目 Artifact、Ledger、受控预览下载、Rich Runtime 与 Replay 替代，不能与主核心代码混淆。

## 工作台迁入审计（OpenSpec 6.1）

| master 文件 | 可迁入的交互核心 | 本项目适配方式 | 明确剥离内容 |
| --- | --- | --- | --- |
| `WorkspaceImageGeneration/useImageEditor.ts` | 文件队列、Object URL 生命周期、原图尺寸读取、Canvas 画笔/橡皮擦/清空、遮罩 PNG、红色半透明合成图 | 保留浏览器临时编辑态；提交时只上传 `File`/遮罩 Blob，由后端登记 input Artifact | Data URL 作为运行身份或历史身份 |
| `WorkspaceImageGeneration/batch.ts` | 单参考图拆分 batch plan、每项独立成功/失败语义 | 后续映射为单次工作台提交下有序输入与 output Artifact；已提交结果不因其它项失败丢弃 | 直接并发请求 master 旧 Tool API |
| `WorkspaceImageGeneration/useImageGenerationSession.ts` | 用户输入校验、请求中/成功/失败 UI 状态和结果集合编排 | 改为消费本项目 Runtime Event、Artifact 卡片、Reader 与 Replay | `requestDirectChat`、Data URL 请求、`rawResponse/debugPayload`、旧 preview/download URL |
| `WorkspaceImageGeneration/useImageGenerationHistory.ts` | 历史分页产品交互 | 改为服务端 Image execution / Run / Artifact / Replay 查询 | 旧 image output 表、浏览器 URL 缓存、localStorage 历史 |
| `WorkspaceImageGeneration/useImageGenerationConfig.ts` 与 `services/imageGeneration.ts` | 非敏感 `mode/size/n/batchMode` 参数形态 | 前端仅保留业务参数；模型配置由 Python 服务端读取 | API Key、Base URL、model、浏览器直连模型、上游响应调试 |
