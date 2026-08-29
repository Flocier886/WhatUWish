## Why

当前平台已经具备首个 DeepSearch Rich Tool 的运行事实、Artifact、Live SSE 与 History Replay 底座，但缺少将已沉淀的调研材料转化为正式 Markdown、网页报告和 HTML 幻灯片交付物的业务能力。接入 Report Rich Tool 能验证 Rich Runtime 的可复用性，并形成“调研 -> 报告 -> 可预览交付”的完整业务闭环。

## What Changes

- 新增 `report_tool`：接受报告任务、显式输入 Artifact、输出文件名和 Markdown/HTML/HTML Slides 格式，调用独立 Python Report 服务完成受控材料聚合、上下文预算和流式生成。
- 新增 Report 专属执行投影与输入 Artifact 关联表，记录报告格式、执行状态、输入输出关系、受控摘要和失败信息；创建可重复执行的 MySQL 部署脚本，所有表和字段附中文注释。
- 新增 Report 稳定阶段协议，复用通用 Rich Progress、Artifact Runtime Registration 与 Rich Replay Registry；阶段事实持久化后才投影至 Live SSE 和 History Replay。
- 新增仅用于当前 Live Run 的 Report 正文增量事件。增量不写入 `runtime_event_ledger`、Tool Invocation、Replay 或最终 Artifact 之外的正文存储；断线或历史查看时回退到稳定阶段和正式 Artifact。
- 扩展 Artifact Preview 合同与前端 Renderer Registry，支持 Markdown、受控 HTML 报告和 HTML Slides Artifact 的按需预览；HTML 内容在隔离渲染环境中展示，前端不读取内部存储定位。
- 参考隔壁公开 `ai-agent-master` 的 Report 格式分流、Prompt、材料截断和流式生成核心逻辑，并按本项目 Artifact/Ledger/Live/Replay 边界重新接入，不复制其直接 URL 文件访问和正文落库模型。

## Capabilities

### New Capabilities

- `report-rich-tool`: 从受控输入 Artifact 生成可交付 Markdown、HTML 或 HTML Slides 报告，并完成 Report 专属执行投影、Artifact 登记和 ReAct observation。
- `report-live-content-stream`: 将 Report 正文增量以非耐久 Runtime Event 投影至当前 Live Run，并保证稳定事实、断线与历史回放边界明确。
- `artifact-html-rendering`: 为 HTML 报告和 HTML Slides 增加后端拥有的版本化预览描述符及隔离 Renderer，同时保持 Artifact 内容访问边界。

### Modified Capabilities

- 无。

## Impact

- Python Tool Service：新增 Report 路由、协议模型、材料读取、Prompt 和流式生成服务，复用现有 LLM 与 Artifact Storage 能力。
- Java Domain/Infrastructure：新增 Report Rich Tool、SSE Client、专属执行投影与 Repository，并扩展 Runtime Event、Artifact Preview Policy 和 Rich Replay Projector Registry 的消费端。
- 数据库：新增 Report 执行及输入关联表、Mapper/Repository 与部署 SQL；不改写既有通用 Ledger/Artifact 表的权威职责。
- Frontend：新增 Report Live delta 状态和展示组件，扩展 Artifact Renderer Registry 与 HTML/Slides Reader。
- 验证：增加 Python、Java、前端定向回归，以及真实 MySQL/MinIO/Live SSE 的简要闭环验收。
