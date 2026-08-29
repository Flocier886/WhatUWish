## ADDED Requirements

### Requirement: Report Python 核心主链必须实体迁入 master 结构
系统 SHALL 在本项目中保留与公开 master `report.py` 可逐段对照的 `report`、`markdown_report`、`html_report`、
`ppt_report` 核心主链。该主链必须保持 master 的格式分流、文件筛选、搜索结果分支、截断顺序、Prompt 选择和
HTML 清洗职责；不得由新的泛化 Service 重写为不同业务流程。

#### Scenario: 开发者对照 Markdown 主链审核
- **WHEN** 开发者同时查看 master `markdown_report` 与本项目 Report 核心模块
- **THEN** 必须能够按文件集合、搜索结果展开、上下文截断、`markdown_prompt` 渲染和流式模型生成的顺序逐段对应

#### Scenario: 开发者对照 HTML 与 Slides 主链审核
- **WHEN** 开发者同时查看 master `html_report`、`ppt_report` 与本项目 Report 核心模块
- **THEN** 本项目必须分别保留 HTML 的 `key_files/files` 处理和 system+user Prompt 调用、Slides 的 md/html 优先筛选及对应 Prompt 生成语义

### Requirement: 核心主链仅通过本项目 Adapter 访问外部能力
系统 SHALL 用本项目 Artifact、模型与流式协议 Adapter 替换 master 的 URL/路径文件读取、模型调用和 URL 文件
交付；核心主链不得读取任意 URL、本地路径、隔壁项目目录或直接向前端返回报告全文。

#### Scenario: 输入材料来自已授权 Artifact
- **WHEN** Java 向 Python Report 私有协议传入合法 Artifact descriptor
- **THEN** Artifact Adapter 必须按输入顺序读取对应 Storage Backend，并向核心主链提供与 master 文件集合兼容的 `file_name/content` 结构

#### Scenario: 运行时部署到独立环境
- **WHEN** 本项目 Python Tool Service 在没有 `ai-agent-master` 目录的环境启动 Report
- **THEN** Report 核心和 Prompt 必须只从本项目已提交代码加载，且不因缺失隔壁目录或跨仓库路径而失败

### Requirement: Master Prompt 内容按本项目 Python 模块组织实体迁入
系统 SHALL 将 master 默认 Report 的 Markdown、HTML system、HTML task、fix HTML system 与 PPT Prompt 内容实体迁入本项目的
Python Prompt 模块，并以等价变量填充生成实际模型输入。系统 MUST 删除不属于本项目既有目录习惯的
`master_report_prompts.yaml`、跨仓库读取和自定义 YAML/Jinja 模板桥接；不得以改写、缩写或自创 Prompt 替代
master 内容。

#### Scenario: HTML 生成使用 master 双消息 Prompt 结构
- **WHEN** Report 输出类型为 `html`
- **THEN** 模型请求必须使用 master HTML system Prompt 与由 master HTML task 模板等价填充的 user Prompt

#### Scenario: Fix HTML 生成选择 master fix Prompt
- **WHEN** Report 输出类型为 `html` 且 `template_type` 为 `fix`
- **THEN** 模型请求必须使用完整迁入的 master `fix_html_prompt` 作为 system Prompt，并与普通 HTML Prompt 保持可区分的实际分支

#### Scenario: Markdown 或 Slides 生成使用对应 Prompt
- **WHEN** Report 输出类型为 `markdown` 或 `ppt`
- **THEN** 模型请求必须分别使用与 master `markdown_prompt` 或 `ppt_prompt` 等价的完整 Prompt 内容，不得退化为通用短提示

### Requirement: Rich Tool 外层合同在核心纠偏后保持稳定
系统 SHALL 保持现有 Report Python 对 Java 的版本化 SSE、稳定阶段、非耐久正文 delta、终态 Artifact descriptor、
受控错误和内部 locator 隔离合同。`ReportService` 必须收缩为外层编排，不得承载格式生成核心。

#### Scenario: 重构后完成一次 Report 调用
- **WHEN** 核心主链成功生成 Markdown、HTML 或 HTML Slides 正文
- **THEN** 外层必须继续按既有顺序发送稳定阶段与受控 delta、将最终正文写入正式 Artifact Storage，并向 Java 返回不泄露 locator 的受控终态结果

#### Scenario: 用户查看历史 Report
- **WHEN** Java 处理已完成 Report 的 Live 或 Replay
- **THEN** 行为必须继续只恢复稳定事实和 Artifact 文件卡，不持久化或伪造恢复报告正文 delta

## MODIFIED Requirements

### Requirement: Report 格式生成遵循受控预算
Python Report 服务 SHALL 以实体迁入的 master `markdown_report`、`html_report`、`ppt_report` 主链处理输入材料：保持
master 的格式分流、文件筛选、搜索结果展开、输入顺序和截断时机，并选择与输出类型对应的完整 master Prompt。
本项目仅可通过 Artifact Adapter 替换 URL/路径读取，通过运行时配置约束上下文预算，并在终态受控摘要中标记截断
或限制；最终 HTML/Slides 在写入 Artifact 前必须清除模型可能附带的 Markdown 代码围栏和多余包装。

#### Scenario: 输入总量超过模型上下文预算
- **WHEN** 输入 Artifact 内容超过当前 Report Runtime 的允许上下文预算
- **THEN** 服务必须按 master 文件集合的确定优先顺序截断材料、继续生成报告，并在终态受控摘要中标记截断或限制信息

#### Scenario: 模型输出 HTML 围栏
- **WHEN** HTML 或 HTML Slides 模型输出包含 `html:` 前缀或 Markdown 代码围栏
- **THEN** 最终写入的 Artifact 必须为可独立预览的 HTML 文本，不得保留该包装
