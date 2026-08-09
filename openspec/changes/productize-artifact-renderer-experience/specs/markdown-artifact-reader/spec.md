## ADDED Requirements

### Requirement: Markdown Artifact 必须在独立阅读面板中展示
系统 SHALL 使用独立、受焦点管理的阅读面板展示 Markdown Artifact，而不是在文件卡或会话消息内部展开正文。阅读面板 MUST 提供文件身份、关闭和允许时的下载操作，并使用自身滚动容器承载长文。

#### Scenario: 从会话交付区打开 Reader
- **WHEN** 用户在 Live 或 History Replay 的文件卡上打开 Markdown 预览
- **THEN** Reader 在独立 Portal 中展示文件标题和正文，背景会话布局及滚动高度保持不变

#### Scenario: 关闭 Reader 返回会话
- **WHEN** 用户使用关闭按钮、Escape 或允许的遮罩操作关闭 Reader
- **THEN** 焦点返回原预览触发器，会话滚动位置恢复为打开前位置，且不触发自动滚动到最新输出

### Requirement: Markdown 渲染必须保持统一安全边界
Markdown 正文 SHALL 通过统一 `SafeMarkdown` 安全管线解析，MUST 支持 GFM 且不得启用任意原始 HTML、脚本、iframe 或危险 URL 协议。外部链接 MUST 使用安全的新窗口属性，远程图片 MUST 在本阶段禁止自动加载并受控降级。

#### Scenario: Markdown 包含脚本和危险链接
- **WHEN** Artifact 正文包含 script、事件处理属性、iframe 或 `javascript:` 链接
- **THEN** 渲染结果不执行、不保留可交互危险内容，也不产生对应网络或脚本行为

#### Scenario: Markdown 包含外部链接
- **WHEN** 用户点击允许协议的外部 HTTP/HTTPS 链接
- **THEN** 链接在新窗口打开并带有 `noopener noreferrer`，原 Reader 状态保持

#### Scenario: Markdown 包含远程图片
- **WHEN** 正文引用未经后端治理的远程图片 URL
- **THEN** Reader 不自动请求该图片，并以不破坏正文布局的受控占位或链接表达

### Requirement: 文档排版必须支持专业长文阅读
Markdown Reader SHALL 为标题、段落、列表、引用、分隔线、行内代码、代码块和表格提供独立且稳定的排版。正文 MUST 使用受控最大行宽、固定字号、非负字距和可读行高，并在窄屏处理长单词、长 URL 和横向内容，不能遮挡相邻 UI。

#### Scenario: 渲染包含多种 Markdown 结构的报告
- **WHEN** 报告同时包含多级标题、段落、嵌套列表、引用、代码和表格
- **THEN** 各内容结构具有清晰层级和间距，正文不会继承工具详情或最终回答的紧凑样式

#### Scenario: 表格和代码行超过正文宽度
- **WHEN** GFM 表格或代码块内容宽于阅读区域
- **THEN** 对应内容在自身区域横向滚动，不扩大 Reader、页面或会话的布局宽度

#### Scenario: 用户复制代码块
- **WHEN** 用户点击代码块的复制图标按钮
- **THEN** 系统复制该代码块的纯文本内容并提供可访问反馈，按钮尺寸和周边排版不发生跳动

### Requirement: 长文必须提供稳定目录与文内导航
Reader SHALL 从安全渲染后的有效 h1-h3 标题生成稳定、去重的锚点，并在标题数量达到产品阈值时显示目录。目录高亮和跳转 MUST 以 Reader 自身滚动容器为作用域，不得滚动背景会话。

#### Scenario: 中文标题和重复标题
- **WHEN** Markdown 同时包含中文标题和多个同名标题
- **THEN** 每个标题获得稳定且唯一的 id，目录项能够分别跳转到正确章节

#### Scenario: 用户通过目录跳转
- **WHEN** 用户选择一个目录条目
- **THEN** Reader 正文滚动到对应标题并更新当前章节状态，背景会话滚动位置不变

#### Scenario: 正文只有少量标题
- **WHEN** 有效标题数量低于目录展示阈值
- **THEN** Reader 不显示多余目录，但标题层级和标准 fragment 链接仍正常工作

#### Scenario: 正文使用非标准引用编号
- **WHEN** Markdown 只有普通 `[1]` 文本而没有标准链接或 fragment
- **THEN** Renderer 不猜测来源、不制造跳转关系，也不依据 DeepSearch 工具名称改写正文

### Requirement: Reader 必须适配桌面、移动端和辅助操作
Reader SHALL 使用同一业务组件适配桌面与移动端。桌面端 MUST 提供稳定受限尺寸和可选目录侧栏；移动端 MUST 使用全屏或近全屏阅读布局、固定操作栏和可收起目录。所有图标操作 MUST 有可访问名称，键盘焦点顺序、Escape、状态提示和 reduced-motion MUST 可用。

#### Scenario: 320 像素宽度打开长文件名
- **WHEN** 用户在最小支持宽度的移动设备打开具有长名称的 Artifact
- **THEN** 文件名受控换行或截断，关闭、下载和目录操作不重叠，正文无页面级横向滚动

#### Scenario: 仅使用键盘阅读和关闭
- **WHEN** 用户仅使用 Tab、Shift+Tab、Enter 和 Escape 操作 Reader
- **THEN** 焦点保持在 Reader 内、所有操作可触达，关闭后回到原文件卡操作

#### Scenario: 用户启用减少动态效果
- **WHEN** 系统检测到 `prefers-reduced-motion: reduce`
- **THEN** Reader、目录跳转和状态反馈不使用非必要动画，同时功能与焦点行为保持完整

### Requirement: Reader 错误和空内容必须可恢复
Reader SHALL 对 loading、空正文、网络失败和受控访问失败提供明确且可访问的状态。网络或暂时不可用错误 MUST 提供重试；已经删除或禁止访问的内容 MUST 不继续保留旧正文。

#### Scenario: 首次加载网络失败后重试
- **WHEN** preview 请求因临时网络问题失败且用户执行重试
- **THEN** Reader 发起新的可取消请求，并在成功后只展示新响应正文

#### Scenario: 重开已删除 Artifact
- **WHEN** 用户关闭已加载的 Reader、Artifact 随后被删除并再次尝试打开
- **THEN** 系统重新请求并展示不存在状态，不从前一次打开恢复缓存正文
