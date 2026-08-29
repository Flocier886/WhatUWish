## Why

`add-report-rich-tool` 已完成 Java、Artifact、Ledger、Live 和 Replay 的正式接入，但当前 Python Report 主流程是重新设计的实现，未保持与公开参考项目 `ai-agent-master` 的核心 Report 代码同构。它既增加了用户后续审核的理解成本，也没有满足“直接复用公开核心实现、只做本项目边界适配”的开发目标；必须在真实效果验收前纠正。

## What Changes

- 将 master `report.py` 的 `report`、`markdown_report`、`html_report`、`ppt_report` 三条核心生成主链实体迁入本项目，保留函数职责、格式分流、文件筛选、截断顺序、Prompt 选择和 HTML 清洗行为。
- 将 master Report Prompt 的实际内容按本项目既有 Python 代码组织方式迁入，删除当前不合场景的 `master_report_prompts.yaml` 文件读取与自定义模板解析中间层。
- 新建清晰、薄的 Artifact / LLM / SSE 适配边界：仅以本项目 Artifact Storage 替换 master URL/本地文件读取，以本项目流式模型客户端和 Artifact descriptor 替换 master 的模型/文件服务出口。
- 保留已经完成且通过审核的 Java `report_tool`、专属执行投影、Ledger、Live delta、Replay 与前端 Reader 合同；Python 纠偏不得绕过或削弱这些边界。
- 重新进行 Python 定向回归、Java 既有定向回归及 Markdown、HTML、HTML Slides 的真实端到端效果验收；撤销旧交接中“Python 核心已完成”的不准确结论，改以本变更验收为准。

## Capabilities

### New Capabilities

- `report-master-core-parity`: Report Python 核心生成链与公开 master 实现保持可逐段对照的同构关系，并通过薄适配层接入本项目运行时。

### Modified Capabilities

- `report-rich-tool`: 修改 Report 生成实现要求，明确核心格式生成链必须直接复用并实体迁入 master Report 行为，而非重新设计近似实现。

## Impact

- 主要影响 `ai-agent-station-study-tools-python/app/report/`、Report 定向测试及 `docs/report-rich-tool-release-handoff.md`。
- 不修改 Report 对 Java 的私有 SSE 合同、数据库 DDL、Java Tool / Ledger / Replay 职责或前端 Artifact API。
- 不增加对 `D:\JavaStudy\ai-agent-master` 的任何运行时依赖；最终运行仅依赖本仓库的 Python 代码与资源。
