## ADDED Requirements

### Requirement: Artifact 使用版本化预览描述符声明 HTML 内容形态
系统 SHALL 允许正式 Artifact 通过受控 preview profile 声明 `html/v1` 或 `html-slides/v1`，并由 Artifact Preview Policy 在访问状态、文件大小和内容类型满足条件时向 metadata、Live 和 Replay 投影该 descriptor。前端不得从工具名、MIME、扩展名或动态 JSON 推断 Renderer。

#### Scenario: HTML 报告 Artifact 可预览
- **WHEN** 已登记的 HTML Report Artifact 声明 `html/v1` 且满足访问与预览预算
- **THEN** Artifact metadata 与文件卡必须声明该精确 preview descriptor，前端 Renderer Registry 必须选择 HTML Renderer

#### Scenario: HTML Slides Artifact 可预览
- **WHEN** 已登记的 HTML Slides Artifact 声明 `html-slides/v1` 且满足访问与预览预算
- **THEN** Artifact metadata 与文件卡必须声明该精确 preview descriptor，前端 Renderer Registry 必须选择 Slides Renderer

#### Scenario: 未知或不可预览的 profile
- **WHEN** Artifact 的 preview profile 未知、格式不匹配、超过预算、不可访问或读取失败
- **THEN** 系统必须保持受控不可预览状态，不得将正文、内部定位或未受支持的 HTML 直接交给前端

### Requirement: HTML 和 Slides 在隔离环境中阅读
系统 SHALL 在独立 sandbox iframe 中预览 HTML 和 HTML Slides Artifact。Renderer 必须禁止与主应用同源执行、顶层导航、表单提交、弹窗和未批准的网络能力；Slides 仅可使用明确允许的静态资源与脚本能力。

#### Scenario: 用户打开 HTML Artifact
- **WHEN** 用户通过现有 Artifact 文件卡打开已授权的 HTML Artifact
- **THEN** 前端必须按需从 Artifact Content API 读取内容并在隔离 iframe 中渲染，主应用 DOM、会话状态和存储不得被该内容访问

#### Scenario: Slides 包含切页或图表脚本
- **WHEN** 用户打开声明为 `html-slides/v1` 的报告 Artifact
- **THEN** Renderer 必须在受控 sandbox 和资源策略内保留该 Slides 的必要交互，同时禁止其获取主应用同源权限或发起未批准连接

### Requirement: Artifact 内容访问边界保持一致
HTML 和 Slides Renderer SHALL 继续通过现有 `runId + artifactId` metadata/preview/download API 请求内容。Runtime Event、Replay DTO、metadata、最终交付区和前端状态不得包含 `storageKey`、`storageRef`、本地路径、对象 key、持久化 URL 或 Artifact 正文。

#### Scenario: HTML Artifact 出现在 Live 与 Replay 中
- **WHEN** Report 完成并在 Live SSE 或 History Replay 中投影 Artifact 文件卡
- **THEN** 文件卡必须仅包含安全 Artifact 元数据和 preview/download capability，正文只在用户主动请求 preview 后进入隔离 Renderer

