## 1. 差异基线与实体迁入准备

- [x] 1.1 逐项核对 master `report.py`、`report.yaml`、`report_file_util.py` 与当前 `app/report`，记录必须原样保留的函数骨架、格式分流、文件筛选、截断、Prompt 与 HTML 清洗行为，以及唯一允许的 Artifact/LLM/SSE/Artifact 交付适配点。
- [x] 1.2 移除当前错误的跨仓库路径读取、`master_report_prompts.yaml`、哈希桥接测试和自定义 YAML/Jinja 模板解释层，确认部署运行时不出现 `ai-agent-master` 或绝对开发机路径引用。

## 2. Master 核心主链与本项目 Adapter

- [x] 2.1 新建 `app/report/report_core.py`，实体迁入 master `report`、`markdown_report`、`html_report`、`ppt_report` 及 HTML 包装清洗逻辑，保持函数职责、排列、分支和变量语义可逐段对照。
- [x] 2.2 新建或收敛 `app/report` 内的 Artifact Adapter，以 Java 私有 descriptor + Artifact Storage Port 替换 master 文件 URL/路径读取，同时保持 `file_name/content`、输入顺序、文本类型边界、搜索结果展开和截断顺序语义。
- [x] 2.3 将 master 默认 Markdown、HTML system、HTML task、fix HTML system、PPT Prompt 原文实体迁入本项目合理的 Python Prompt 模块，使用显式等价渲染填充 `task/files/key_files/date/current_time`；`template_type=fix` 必须实际选择完整 fix Prompt；不新增 YAML 文件，不缩写或自创 Prompt。
- [x] 2.4 将本项目 OpenAI-compatible 流式客户端封装为与 master `ask_llm` 调用形态相容的 LLM Adapter；保留 HTML system+user 与 Markdown/PPT 单 Prompt 调用结构，保持现有超时、重试和 secret 隔离。

## 3. Rich Tool 外层收缩与合同回归

- [x] 3.1 收缩 `ReportService`：只负责请求/稳定阶段、调用 `report_core`、Live delta 聚合、正式 Artifact 写入、终态 descriptor 与受控失败结果；不得继续承载三种格式的业务分支、Prompt 选择或文件筛选。
- [x] 3.2 复核 Python SSE 路由、Java Report Stream Client、Artifact Runtime、Ledger、Live delta、Replay 与前端 Reader 合同未被核心纠偏改变；修复因核心迁入造成的最小协议回归。
- [x] 3.3 为 master 同构性补定向测试：核心函数/分流、Markdown/HTML/PPT Prompt 原文关键段、HTML 双消息结构、Artifact 文件顺序与截断、HTML 清洗、零跨仓库运行时依赖；删除错误结构对应测试。

## 4. 真实效果验收与交接纠正

- [x] 4.1 运行 Python 定向回归、Java Report/Artifact 定向回归、前端 Report/Renderer 定向回归、相关 build/lint 与 `git diff --check`。
- [x] 4.2 在真实 Python、Java、MySQL、MinIO 和前端环境分别验收 Markdown、HTML、HTML Slides：核验 master 主链生成效果、Live delta、Artifact 预览/下载、HTML/Slides 隔离展示、Slides 交互和 History Replay。
- [x] 4.3 更新 `docs/report-rich-tool-release-handoff.md`：撤销或修正旧文档中对 Python 核心生成“已完成”的不准确描述，分开记录本纠偏已验证事实、仍待用户效果审核事项、阶段外问题与已修复中间故障。
- [x] 4.4 执行 `openspec validate restore-report-master-core-parity --strict`，确认所有任务完成；未经用户明确批准不得提交、推送或归档。
