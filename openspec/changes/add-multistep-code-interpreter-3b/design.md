## Context

3A 已搬入 master 的本地/E2B 持久 Python 执行器、权限策略和会话文件同步，并接好 Java 材料桥、Artifact Ledger、Live/Replay。master 的 `code_interpreter.py`、`ci_agent.py`、`final_answer_check.py` 与 `code_interpreter.yaml` 在一次工具调用中完成最多十步的模型生成、代码执行、观察、修正和结论；Java `CodeInterpreterTool` 存在，但默认工具工厂只装配 `code_execution`。

## Goals / Non-Goals

**Goals:** 让 `code_interpreter` 在本站显式启用时可被主 Agent 发现并完成真实多步分析；沿用 master 的内部循环与 prompt；过程可回放，结论与文件可交付。

**Non-Goals:** 3C 搜索来源导入、master 的 URL/OSS 文件链、浏览器和桌面能力、对 Python 内部每个 LLM token 建独立主 Agent Ledger、替换 3A。

## Decisions

1. Python 以 master `CIAgent`、`FinalAnswerCheck` 和完整 prompt 为来源，保留 `smolagents` 多步语义、内部持久执行器与错误后修正。复用 3A `PythonSandboxExecutor`、policy、E2B；服务端固定最大步数、每步与总超时/输出预算。模型连接优先读取本站 `code-interpreter-runtime`，未单独配置时依次复用 `deepsearch-runtime`、现有通用 `research-runtime` 的 model/api-base/api-key；密钥不来自 Java 请求。
2. Java 使用独立 `code_interpreter` Rich Tool，模型参数为任务与可选报告名；工作区根、授权输入、session/run/toolCallId 和预算由 Java 注入。3A `code_execution` 保持原入口；3B 单独启用，先不增加自动路由器。内部循环只对应一条主 Tool Invocation，步骤成为子事实和安全展示投影。
3. master 的临时工作区与 URL 下载换成本站会话工作区：已授权 `inputs/` 可读，`outputs/` 可持续编辑和交付。E2B 内工作副本可改，上传原件和本地输入不反写；每次调用刷新授权输入。最终只收集本次有效 `outputs/` 变更。master prompt 的步骤格式和核心规则完整搬运，文件路径、单文件软指令、路径帮助和交付文本按本站目录合同适配。
4. Python 私有 SSE 发送有界、带序号的步骤事件和明确终态；Java 验证身份、顺序和大小后投影到现有 Runtime Event/Replay。每步代码与观察可见但不作为正式文件；最终 Markdown 报告和图表/数据文件通过本站 Content Store 与 Artifact Ledger 登记。只有确认的 Artifact ID 给模型和前端，失败时保留可用诊断且不声明未登记文件。
5. 浏览器 Runtime SSE 退订不取消 Run；Java 工具请求真实中断或 Python HTTP 断线应取消内部循环和当前沙箱执行，不登记迟到产物。失败/耗尽步数必须是明确终态，不能用断流冒充成功。

### Java Rich Tool 分层修正

`code_interpreter` 在 Java 侧实现本站 `RichTool`，由 `RichToolRunner` 以 `rich_code_interpreter` 来源建立一条 Tool Invocation。专属工具拥有 Python 私有 SSE、步骤事实、最终文件交付与 Tool 终态；普通 `DefaultToolRunner` 不处理 3B 过程，也不通过 `ThreadLocal` 传递 Invocation。SSE 协议客户端位于 `rich/codeinterpreter`。工作区输出原字节复核/Content Store 写入，以及批量 Artifact 登记/失败补偿由 3A 材料工具和 3B Rich Tool 共用服务承担，保持 3A 行为和 3B 原有 `code_interpreter.step.v1` 展示协议。

## Risks / Trade-offs

- [master prompt 与代码中“只生成一份文件”不一致] → 保留其聚焦交付意图，允许确需同时交付报告、数据和图表的有效文件。
- [内部多次模型调用增加成本和延迟] → 固定总步数/时限、每步模型预算，并暴露实际进度。
- [master 默认未装配该工具] → 本站显式工具开关与真实 Agent 选择验收，不宣称 master 默认已使用。
- [临时沙箱变量与跨 Run 文件寿命不同] → 变量只保留在一次 3B 调用内部，文件按本站会话工作区保留。

## Migration Plan

默认关闭 3B；安装新 Python 依赖并验证模型与沙箱后按环境开启 Java/Python 工具。关闭开关可停止新调用，已登记 Artifact/Replay 仍可读取。

## Open Questions

生产 E2B 模板与资源策略沿 3A 交接；个人开发阶段可用现有模型与 E2B 配置验证，不把开发证据写作生产验收。
