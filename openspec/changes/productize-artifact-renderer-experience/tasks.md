## 1. 后端预览合同与能力策略

- [x] 1.1 在 Artifact content 领域包中新增普通 Java 类 `ArtifactPreviewDescriptor`，固定首个 `markdown/v1` 合同并确认没有使用 Java `record`
- [x] 1.2 新增集中式 Artifact 预览策略，统一 MIME/后缀规范化、访问状态、已知大小、`64 KiB` 预算与 descriptor/capability 计算，并补齐支持、超限、大小缺失和未知格式单元测试
- [x] 1.3 扩展 `ArtifactDeliveryFile` 与 `ArtifactDeliveryFileEntity` 的可选 preview 字段，保持原 capability 兼容并保证 `previewSupported=true` 时 descriptor 必须存在
- [x] 1.4 扩展 `ArtifactCreatedPayload`、Live mapper、最终 `fileList` mapper 与 Replay mapper，使它们复用同一预览策略且不改变 Runtime Event 顶层 v1 合同
- [x] 1.5 调整 `ArtifactContentAccessService` metadata/preview 判断，使 Store inspect 后的实际大小和当前访问决策成为动作时权威结果，超限、缺失、软删除和无权限继续受控失败
- [x] 1.6 扩展 Java 投影一致性与内容访问测试，覆盖 Live/final/Replay/metadata 的 `markdown/v1`、大文件 fail closed、旧/删除事实降级以及 descriptor 中不存在正文、路径、locator 和 URL

## 2. 前端 Artifact 合同与内容 Gateway

- [x] 2.1 在前端 Artifact 类型中增加受控 preview descriptor，并为 `sanitizeArtifact` 实现嵌套白名单、未知 kind/version 保留及不安全字段剔除测试
- [x] 2.2 抽取前端 API 基础地址解析，新增 `ArtifactContentDataSource` 接口和 HTTP 实现，使用编码后的 `runId + artifactId` 请求 preview 并即时构造 download href
- [x] 2.3 为 Artifact Content Gateway 建立 403、404、409、网络失败、文本响应和 AbortSignal 测试，确保错误正文和内部字段不进入用户状态
- [x] 2.4 从 `ArtifactReferenceItem` 删除直接 `fetch`、环境地址拼接和正文状态，为后续 Reader 接入保持文件卡纯展示边界

## 3. Reader 状态机与 Renderer Registry

- [x] 3.1 实现按 `preview.kind + preview.schemaVersion` 精确匹配的 `ArtifactRendererRegistry`，只注册 `markdown/v1` 并为缺失、未知 kind、未知版本和未来模拟注册补测试
- [x] 3.2 实现 `useArtifactPreview` 或等价 Reader 状态机，覆盖 idle/loading/ready/forbidden/not-found/unavailable/network-error、重试和正文释放
- [x] 3.3 在关闭、切换 Artifact 和卸载时取消当前请求，并使用请求身份防止迟到响应覆盖新选择，补齐竞态和取消测试
- [x] 3.4 保证缺少 descriptor 或 Registry 未命中时不请求 preview，仍按独立 `downloadSupported` 提供下载降级

## 4. 文件卡与独立阅读面板

- [x] 4.1 由 `ArtifactReferenceList` 管理唯一当前选中 Artifact，将 `ArtifactReferenceItem` 改为非嵌套按钮的文件身份、状态和显式预览/下载操作组件
- [x] 4.2 使用现有 Radix Dialog 实现 `ArtifactPreviewDialog`，提供文件标题、类型、大小、关闭、下载、loading、空内容、受控错误和重试状态
- [x] 4.3 为 Reader 建立独立正文滚动容器，移除卡片 `scrollIntoView`，验证打开/关闭不会改变 `conversation-scroll` 高度和 `scrollTop`、不会触发自动跟随最新输出
- [x] 4.4 完成 Escape、遮罩、焦点陷阱、关闭后返回原触发器、图标按钮名称和 tooltip 等键盘与辅助功能行为测试
- [x] 4.5 验证 Live Run、最终交付和 History Replay 都通过同一文件卡与 Reader 入口展示，且不可访问历史 Artifact 不出现无效操作

## 5. Markdown 安全渲染与长文体验

- [x] 5.1 审计并按最小范围增加标题 slug/结构处理依赖，锁定 sanitize 与 slug 插件顺序，不引入富文本编辑器或语法高亮引擎
- [x] 5.2 重构 `SafeMarkdown` 为统一安全内核和受控 compact/answer/document 变体，保持 GFM、禁止任意 HTML/危险协议/iframe，并对外链与远程图片实施受控策略
- [x] 5.3 实现 `MarkdownArtifactRenderer` 的标题、段落、列表、引用、分隔线、行内代码、代码块、复制操作和 GFM 表格组件
- [x] 5.4 从安全渲染后的 h1-h3 生成稳定去重目录，使用 Reader scroll root 完成章节高亮、目录跳转和标准 fragment 导航，并覆盖中文/重复标题
- [x] 5.5 明确不猜测非标准 `[1]` 引用或 DeepSearch 工具语义，为非链接引用、外部链接和同文档 fragment 增加行为测试
- [x] 5.6 使用 CSS Modules 隔离文件卡、Reader 和 document Markdown 样式，删除内嵌预览及重复全局 Markdown 规则，保持普通回答和工具详情的基础样式不被污染
- [x] 5.7 完成固定字号、`letter-spacing: 0`、`68-74ch` 行宽、表格/代码横向滚动、长 URL 换行、稳定按钮尺寸和无布局重叠的桌面排版
- [x] 5.8 完成 `320px` 起始宽度的全屏/近全屏移动 Reader、固定操作栏、折叠目录、长文件名处理和 `prefers-reduced-motion` 适配

## 6. 回归、真实验收与交接

- [x] 6.1 扩展 Artifact 文件卡、Reader、SafeMarkdown、Registry、Reducer 和 Conversation 组件测试，覆盖安全降级、请求次数、焦点、滚动、响应式结构及内部字段零展示
- [x] 6.2 运行前端全量 test、lint 和 build，运行 Java Artifact/Runtime/Replay 定向回归与全模块 package，并执行 `git diff --check`
- [x] 6.3 使用 Playwright 在桌面和移动视口真实验证打开、长文滚动、目录、代码复制、关闭返回、下载和 Replay，保存并检查截图且确认 Console 无错误、UI 无重叠
- [x] 6.4 生成新的真实 DeepSearch Markdown Artifact，验收 Live -> 最终交付 -> Reader -> download -> History Replay -> 软删除后重新打开不可访问的完整链路
- [x] 6.5 审计 SSE、final、metadata、Replay、错误响应和前端状态，确认 `storageKey`、`storageRef`、路径、对象 key、持久化 URL 和正文探针均未越界
- [x] 6.6 更新 `AGENTS.md` 与新的第二阶段 release handoff，记录合同、职责、依赖、测试结果、真实验收标识、未来 Renderer 接入步骤和仍未实现的 OSS/治理边界
- [x] 6.7 运行 `openspec validate productize-artifact-renderer-experience --strict` 并将全部任务完成状态与实现结果核对一致
