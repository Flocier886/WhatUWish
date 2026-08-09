## ADDED Requirements

### Requirement: Artifact 内容访问必须由独立 Gateway 承担
前端 SHALL 通过独立 Artifact Content Gateway 请求预览内容并即时构造下载入口。Gateway MUST 只使用 `runId + artifactId` 定位公共文件资源，不得接收或返回 `storageKey`、`storageRef`、本地路径、对象 key 或持久化访问 URL，也不得与 Runtime SSE 状态管理混为同一职责。

#### Scenario: 用户打开 Artifact 预览
- **WHEN** 用户对具有受支持预览描述的文件执行预览操作
- **THEN** Gateway 使用编码后的 `runId + artifactId` 请求 Artifact Content preview API，且正文不写入 Runtime reducer 或 History Replay 状态

#### Scenario: 用户下载 Artifact
- **WHEN** 文件声明 `downloadSupported=true` 且当前可访问
- **THEN** Gateway 为当前操作构造受控 download API 地址，但该地址不写入 Artifact 状态、Runtime Event 或持久缓存

### Requirement: Reader 请求必须具有可取消且防竞态的状态机
Reader Host SHALL 明确区分 idle、loading、ready、forbidden、not-found、unavailable 和 network-error 状态。关闭 Reader、切换 Artifact 或卸载组件时 MUST 中止当前请求，过期响应 MUST 不得覆盖较新的 Artifact 或已经关闭的界面状态。

#### Scenario: 加载过程中关闭 Reader
- **WHEN** 用户在 preview 请求完成前关闭阅读面板
- **THEN** 当前请求被取消，迟到响应不会重新打开面板、保存正文或更新已卸载组件

#### Scenario: 快速切换两个 Artifact
- **WHEN** 第一个文件请求尚未完成时用户打开第二个文件
- **THEN** 第二个文件拥有新的请求身份，第一份响应即使更晚到达也不能覆盖第二个文件内容和状态

#### Scenario: 文件服务返回受控错误
- **WHEN** preview API 返回 403、404 或 409
- **THEN** Reader 分别显示无权访问、不存在或当前不可预览的受控状态，并且不展示响应中的底层异常文本

### Requirement: Renderer 必须通过精确版本注册选择
前端 SHALL 使用显式的 `preview.kind + preview.schemaVersion` 注册表选择 Renderer。Registry MUST 不依赖工具名、Artifact 类型、文件名、动态工具 JSON 或 Rich Tool presentation，并且本阶段 MUST 只注册真实可用的 `markdown/v1` Renderer。

#### Scenario: 精确命中 Markdown Renderer
- **WHEN** Artifact 可访问、`previewSupported=true` 且描述为 `markdown/v1`
- **THEN** Reader 请求受控正文并将其交给 Markdown Renderer

#### Scenario: 未知 Renderer
- **WHEN** descriptor 缺失、kind 未知、版本未知或本地没有注册实现
- **THEN** 系统不请求 preview 内容，显示通用不支持状态，并在允许时继续提供下载操作

#### Scenario: 未来增加 JSON Renderer
- **WHEN** 后续版本发布受控 `json/v1` 响应合同和对应前端注册项
- **THEN** 文件卡、Reader Host、Gateway 和会话状态模型无需依据工具来源新增分支即可选择 JSON Renderer

### Requirement: 文件卡与 Reader 必须职责分离
Artifact 文件卡 SHALL 只展示文件名称、摘要、类型、大小、来源、访问状态和显式操作入口。文件卡 MUST 不保存或内嵌长文正文，不得将包含下载链接和按钮的整张卡声明为一个嵌套按钮；同一交付列表 SHALL 只维护一个当前 Reader 选择。

#### Scenario: 打开长 Markdown 文件
- **WHEN** 用户点击文件卡上的显式预览操作
- **THEN** 正文在独立 Reader 中打开，文件卡和会话消息高度不会随正文长度增长

#### Scenario: Artifact 当前不可访问
- **WHEN** `accessState` 不是 AVAILABLE 或对应 capability 关闭
- **THEN** 文件卡保留历史身份和受控状态说明，但不渲染不可执行的预览或下载操作

### Requirement: Renderer 扩展不得提前制造空实现
系统 SHALL 只为具有稳定后端内容合同、明确产品价值和完整测试的内容形态注册 Renderer。新增 Renderer MUST 复用既有 Gateway、Reader Host、Registry 和访问边界；不得为每个工具、skill 或模型创建专属文件 Renderer。

#### Scenario: 新工具生成现有 Markdown Artifact
- **WHEN** 任意新工具生成满足 `markdown/v1` 合同的 Artifact
- **THEN** 现有 Markdown Renderer 直接处理该文件，无需增加工具名判断或专属组件

#### Scenario: 只有未来需求但没有内容合同
- **WHEN** 产品计划中提到 PDF、图片或表格预览但后端尚未提供稳定安全合同
- **THEN** 本阶段不注册占位 Renderer，文件继续使用通用卡片与下载降级
