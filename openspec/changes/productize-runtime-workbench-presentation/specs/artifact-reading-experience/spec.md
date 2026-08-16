## ADDED Requirements

### Requirement: Artifact 文件卡必须建立稳定的信息与操作层级
系统 SHALL 在 Live、最终交付与 History Replay 共用的文件卡中清晰展示文件名、摘要、访问状态、类型、大小、来源以及预览和下载操作。文件卡 MUST 只消费公开 ArtifactReference，不得根据工具名、MIME、扩展名或内部 locator 决定内容 Renderer。

#### Scenario: 展示可访问文件
- **WHEN** Artifact 当前支持预览和下载
- **THEN** 文件卡突出文件身份与摘要，以紧凑元信息显示类型、大小和来源，并提供带 tooltip 的预览与下载图标按钮

#### Scenario: 展示不可访问文件
- **WHEN** Artifact 因软删除、权限或物理不可用而不能访问
- **THEN** 文件卡保留历史身份和受控状态，关闭无效操作且不因状态文案改变基本布局尺寸

### Requirement: Artifact Reader 必须提供稳定阅读壳层
系统 SHALL 在用户打开可预览 Artifact 时呈现独立文件头、固定操作区、目录和唯一正文滚动根。文件名、关闭、下载、目录和正文 MUST 在加载、打开和滚动期间保持可辨识且不得互相遮挡。

#### Scenario: 桌面端打开长篇 Markdown
- **WHEN** 用户打开包含多级标题的 `markdown/v1` Artifact
- **THEN** Reader 显示稳定头部、可用目录、受控正文宽度和清晰背景，底层会话不得穿透正文干扰阅读

#### Scenario: 长文件名占满头部
- **WHEN** 文件名超过头部可用宽度
- **THEN** 文件名受控换行或截断，下载与关闭按钮保持固定尺寸并始终位于视口内

### Requirement: Markdown 文档必须具有完整阅读层级
系统 SHALL 仅在 `document` 变体内为标题、段落、列表、引用、链接、分隔线、行内代码、代码块和 GFM 表格提供稳定字号、行高、间距和对比度，并保持 `letter-spacing: 0`。宽内容 MUST 在自身区域滚动，不得扩大 Reader 或页面宽度。

#### Scenario: 渲染中英文复杂研究文档
- **WHEN** Markdown 包含中英文长标题、段落、嵌套列表、引用、链接和强调文本
- **THEN** 内容形成清晰阅读节奏，长单词与长列表项不会越出正文容器

#### Scenario: 渲染长代码与宽表格
- **WHEN** Markdown 包含长代码行和多列表格
- **THEN** 代码块与表格各自在局部横向滚动，复制按钮、表头、单元格和正文不重叠

### Requirement: Reader 必须从 320px 起保持响应式可用
系统 SHALL 在桌面、移动与 320px 窄屏下保持 Reader 操作可触达、目录可用、正文可读和复杂内容受控。移动端 MUST 使用稳定全视口或近全视口布局，并在关闭后恢复触发元素焦点和底层会话滚动位置。

#### Scenario: 320px 打开复杂 Artifact
- **WHEN** 用户在 320px 视口打开包含长文件名、目录、代码和宽表格的文件
- **THEN** 主要操作全部可见，正文可纵向阅读，页面无横向溢出或不连贯重叠

### Requirement: Reader 必须保持内容访问与安全合同
系统 SHALL 继续只按 `preview.kind + preview.schemaVersion` 选择 Artifact Renderer，并在用户动作后通过 Java File Service 获取正文。Reader MUST NOT 使用 Rich presentation、工具名、MIME、扩展名、Python `artifact_read` 或对象存储定位信息绕过 Registry 与 Content Gateway。

#### Scenario: 收到未知预览版本
- **WHEN** Artifact 的 preview kind 或 schemaVersion 未注册
- **THEN** 文件卡受控降级且不请求正文，不尝试通过文件名或来源猜测 Renderer

#### Scenario: Markdown 包含远程图片或不安全内容
- **WHEN** Renderer 处理带远程图片或潜在不安全 HTML 的 Markdown
- **THEN** 既有 sanitize 顺序继续生效，远程资源使用受控占位且不自动请求第三方内容

### Requirement: 视觉验收必须基于稳定最终状态
系统 SHALL 在桌面、移动和 320px E2E 中等待 Dialog/Sheet 动画、字体、正文与布局稳定后再截图和测量。验收 MUST 检查 Console、失败资源、边界、重叠、页面级横向溢出、目录、代码复制、表格滚动、预览、下载、关闭恢复和重新打开。

#### Scenario: 入场动画尚未结束
- **WHEN** Reader 已可见但动画或字体布局仍在变化
- **THEN** E2E 不得保存最终截图或执行最终边界断言，而应等待真实稳定条件

#### Scenario: 使用真实对象存储 Artifact 验收
- **WHEN** 稳定 fixture 验证通过并复用已有真实 S3 Artifact
- **THEN** 系统证明 Reader 可经既有 File Service 完成预览和下载，不重新执行耗时 DeepSearch 或修改 MinIO 数据
