## Context

Report 的 Java 接入、Artifact、Ledger、Live delta、Replay 和 HTML/Slides Reader 已经完成，但 Python 侧
`app/report/service.py` 把材料读取、格式分流、Prompt 渲染、模型调用和交付协议重新组合成新的业务流程。该
流程无法与公开参考 `D:\JavaStudy\ai-agent-master\reactor-tool\reactor_tool\tool\report.py` 逐段对照，违背
本阶段“核心实现直接迁入、仅适配本项目 I/O 边界”的目标。

master 的业务核心是 `report -> markdown_report / html_report / ppt_report`，以及 `file_util` 中的文件集合、
截断和 HTML 清洗职责。其 URL/本地路径读取、URL 文件交付和直接向前端返回全文不适用于本项目；这些边界已由
Artifact Storage、Java 私有 SSE、Ledger、Live/Replay 和 Reader 正式承接。

## Goals / Non-Goals

**Goals:**

- 在本项目内实体迁入 master 的 Report 核心生成结构，使开发者可以逐段对照 master `report.py` 审核。
- 仅在文件读取、模型调用、流式 Live delta、正式 Artifact 交付和受控跨语言协议处做薄适配。
- 让 Prompt 内容以本项目合理的 Python 代码组织存在，不新增不合目录语义的 YAML 资源文件，也不产生跨仓库
  运行时读取依赖。
- 保持 Java `report_tool` 和既有通用 Runtime/Artifact/Replay 合同不变，重新验证 Markdown、HTML、HTML Slides
  的真实生成效果。

**Non-Goals:**

- 不复制 master 的 URL 文件下载、任意本地路径访问、URL 文件服务、完整正文持久化或前端直渲染模式。
- 不重做 Java Tool、数据库、Artifact Reader、Ledger、Live delta、Replay 或前端协议。
- 不新增 master 未具备的 Planner/Writer/Reviewer 多 Agent、PPTX、章节级重试、图片生成或 Report 工作台。
- 不在本次纠偏中处理 Session Replay 分页；该问题需作为独立 Ledger/Replay 演进设计。

## Decisions

### 1. 以 `report_core.py` 实体迁入 master 生成主链，保留代码骨架

本项目新增 `app/report/report_core.py`，迁入并保留下列 master 函数和顺序：

```text
report
  -> markdown_report
  -> html_report
  -> ppt_report
```

`report_core.py` 的函数职责、格式分流、文件筛选条件、搜索结果分支、截断时机、Prompt 选择、HTML 双消息调用
与 HTML 清洗必须与 master 对应实现高度一致。为适配本项目，可改动 import、类型、同步/生成器形态和下游调用
参数，但不得把核心逻辑再次收缩进另一套总控 Service 或重写成不同的算法。

选择该方案而不是继续扩充当前 `ReportService`，因为当前结构已无法让用户通过 master 源码建立同一份核心认知；
物理保留函数结构才是节省实现时间和后续审核时间的方式。

### 2. 用三类薄 Adapter 替换 master 的外部 I/O

`report_core.py` 只依赖三个具备 master 同名语义的本项目适配函数：

| master 外部职责 | 本项目 Adapter | 不得改变的结果语义 |
| --- | --- | --- |
| `download_all_files` / `get_file_content` | `ReportArtifactAdapter.download_all_files` | 返回 `file_name`、`content` 的文件列表，保持输入顺序；内容来自已授权 descriptor 和 Artifact Storage |
| `truncate_files` / `flatten_search_file` | `ReportArtifactAdapter.truncate_files` / `flatten_search_file` | 保持 master 的文件优先顺序、顺序累积截断和搜索结果文件展开语义 |
| `ask_llm` | `ReportLlmAdapter.ask_llm` | 按 master 的单 Prompt 或 system+user 消息结构流式产生正文 chunk |
| `upload_file` | Service 外层 `persist_text` | 最终正文进入正式 Artifact，不向核心逻辑暴露 URL 文件服务 |

Java 已先完成输入 Artifact 授权；Python Adapter 不接受 URL、路径或任意文件名作为读取能力，只使用 Java 私有请求
中的 `storageType + storageKey`。这保留 master 的核心文件集合语义，同时不绕过本项目安全边界。

### 3. Prompt 原文迁为 `app/report/prompts.py` 的 Python 常量和渲染函数

删除 `master_report_prompts.yaml`、其哈希测试和 YAML 读取/自定义模板解释器。将 master 默认使用的
`markdown_prompt`、`html_prompt`、`html_task`、`fix_html_prompt`、`ppt_prompt` 原文物理迁入 `app/report/prompts.py`，并使用简单、
显式的 Python 函数填充 master 原有 `task`、`files`、`key_files`、`date`、`current_time` 插槽。

该项目已有 DeepSearch Python Prompt 以 Python 模块组织；Report 采用同一目录习惯。迁入时不改写、压缩或以
新 Prompt 替代原文。`template_type == "fix"` 必须实际选择 `fix_html_prompt`，不得退化为普通 HTML Prompt。仅允许把 master 的 Jinja 文件循环改为等价 Python 拼接，以接收 Artifact Adapter 返回的
`file_name/content` 数据；生成出来的实际 Prompt 内容必须等价保留 master 的指令与模板结构。

### 4. `ReportService` 收缩为本项目 Rich Tool 编排外层

保留 `ReportService` 的请求校验后调用、稳定阶段、Live delta 聚合、最终 Artifact descriptor、受控失败结果和
跨语言协议责任。它必须调用 `report_core.report(...)`，而不是包含 Markdown/HTML/PPT 的业务分支、文件选择或
Prompt 选择。

这样 Java/Python 私有协议、Stable Fact、非耐久 delta 与 Artifact 注册完全不影响 master 核心的可对照性。

### 5. 配置只保留既有 `config/application.yaml` 的 `report-runtime`

`report-runtime` 是已有服务级配置位置，保留模型、超时、重试、输入/输出/delta 预算；不在 `app/report` 增加
新的 YAML 资源或运行时跨项目路径。模型连接是否允许继承 `research-runtime` 必须在实现时根据现有配置边界明确
决定；不得以未审核的隐式 fallback 掩盖 Report 专属配置缺失。

## Risks / Trade-offs

- [直接迁入 master Prompt 含 CDN、URL 和完整正文假设] → 保留 Prompt 的核心效果，但在 Adapter/Renderer 安全边界
  审计允许的静态资源；URL 文件读取、URL 交付与正文持久化不会迁入。
- [master 用 Jinja2，而本项目当前依赖未包含 Jinja2] → 不为渲染一份固定 Prompt 引入临时依赖；用小型显式 Python
  渲染函数等价填入已知变量和文件列表，Prompt 原文不可被改写。
- [重构损坏已验证 Java 闭环] → Python 对外 SSE schema、稳定阶段、delta、终态 Artifact descriptor 与 Java 合同
  保持不变；先跑 Python 定向回归，再跑既有 Java/前端定向回归及真实端到端。
- [输入文件筛选与 master 不完全一致] → 在测试中用 Markdown、HTML、TXT、CSV 与 `_search_result.txt` 样本固定
  格式分流、过滤和截断顺序；因 Artifact 安全边界无法支持的类型要给出受控限制，而不是悄悄改变业务规则。

## Migration Plan

1. 对当前 `app/report` 做只读差异基线，列出 master 函数、Prompt 段和本项目适配点。
2. 实体迁入 `report_core.py` 与 Python Prompt 常量，建立 Artifact/LLM Adapter；删除当前错误的 YAML 资源与自定义
   解释层，收缩 `ReportService`。
3. 执行 Python 单元回归，验证核心函数结构、Prompt 等价内容、格式分流、输入顺序/截断、HTML 清洗与 Artifact
   输出。
4. 执行 Java/前端既有定向回归，真实启动 Python/Java/MinIO/前端，分别验收 Markdown、HTML、Slides 的实际效果。
5. 更新旧 Report handoff：原“Python 核心生成完成”事实必须改为由本变更真实验收替代；未经用户审核不得提交、
   推送或归档。

回退方式：在提交前仍处于同一工作树，若迁入实现导致协议回归，保留 Java 适配不动，只回退 Python Report 核心
目录到此次纠偏前已能工作版本，再针对 Adapter 边界修正；不得通过恢复跨目录读取或保留 YAML 临时桥接回退。

## Open Questions

- 无阻塞问题。最终真实模型输出的质量、HTML 视觉和 Slides 交互由用户在本变更实现后亲自验收，不用测试通过
  替代用户效果确认。
