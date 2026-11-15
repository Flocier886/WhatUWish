# 3B 多步代码分析交接（2026-11-04）

当前材料桥令牌的本机配置方式见 `docs/local-runtime-readiness-audit-2026-11-13.md`；以下原始阶段记录中的环境变量方式仍适用于部署，但已不是本机启动的唯一方式。`code_interpreter` 两端启用开关仍按本阶段默认关闭的约定执行。

## 2026-11-05 输出 Artifact ID 交接边界修正

- 依据 `openspec/changes/clarify-code-interpreter-artifact-handoff/` 修正原失败 Run `fd17ed84-4928-4d6a-bda5-ec2f784e852f` 暴露的任务分工。原任务的内部 Agent 第一步实际读取 156 字符、第二步写出报告；主 Agent 却把最终输出 Artifact ID 的要求放进内部 `task`。内部 Agent 当时只可见工作区路径，第三步发生一次自然语言终答解析错误，后续重复输出“写入工具未返回 ID”，最终耗尽十步。不能将其描述为输入文件读取或沙箱故障，也不能断言终答判定每一步的具体理由，因为未保存判定模型原始回复。
- Java `code_interpreter` 工具说明与 `task` 参数说明现明确：内部 Agent 完成分析、写文件和结论后，工具外层才登记并向主 Agent 返回 Artifact ID。Python 的 master 风格任务模板与 `FinalAnswerCheck` 提示同步限定内部完成条件；即使委托包含最终输出 ID，也只按已完成的分析与文件写入判断，不在内部预造 ID。输入来源 Artifact ID 仍可作为来源事实。CIAgent 循环、十步预算、沙箱权限、Java 登记时序、Live/Replay 合同均未改。
- 定向验证：Python `test_code_interpreter.py` 8 通过、3 个需外部条件用例跳过；新增回归覆盖含最终 ID 要求的两步分析收口。已配置真实模型在本地沙箱复测同类委托，实际写出 `outputs/3c-source-report.md`，报告含 156 字符统计和来源 URL，内部 3 步成功结束；首步仍有一次代码格式解析错误，随后模型自行修正。Java `CodeInterpreterRichToolTest` 与 `WorkspaceArtifactDeliveryServiceTest` 合计 7/7，通过成功登记后 observation 返回 ID、登记失败撤回 ID 的测试。OpenSpec 严格校验通过。
- 本轮尚未重启 Java/Python 服务做完整 Agent Run，故真实模型复测只证明 Python 内部收口，Java ID 交付由定向测试和此前 3B/3C 真实 Run 支撑；不能将本轮称作新增的完整端到端验收。用户代码审核、最终验收、提交、推送及归档仍待进行。

## 2026-11-04 Java Rich Tool 分层修正

- 已修正：`code_interpreter` 改为本站 `RichTool`，由 `RichToolRunner` 分流，工具自身完成同一 Tool Invocation 的步骤、文件交付、终态；Java 来源类型为 `rich_code_interpreter`。普通 Runner 的 3B 特判、`ThreadLocal` 与通用 `PythonToolClient` 内的 3B SSE 已移除。新版 master 的工具自持多步流与结果语义仍是参考，本站采用已有 Rich Tool 接口适配。
- 已修正：3A 材料工具与 3B Rich Tool 共用工作区文件原字节复核/Content Store 写入，以及批量 Artifact 登记和失败补偿。`code_interpreter.step.v1` Live/Replay 合同及 Python 多步内核未改。
- 本轮验证：Java 定向回归 21/21 通过，覆盖 Rich Runner 分流、单次 Tool Invocation 终态、私有 SSE 身份、步骤投影、Replay、材料持久化、登记失败撤回 Artifact ID，以及写入后中断撤回未登记对象。`openspec validate --strict` 与 `git diff --check` 通过。此前真实 Agent Run/E2B 证据属于分层修正之前；本轮尚未用重新启动的 Java 服务重做真实 Agent Run，不能把旧证据说成新代码的端到端验收。用户代码审核与最终验收仍待进行。
- 待办与边界：本轮分层修正的代码与定向回归已完成；真实 Agent Run 重验及用户最终验收尚未完成。生产 E2B 策略、3C 搜索和旧管理查询问题仍沿下文单列，不因本次调整改变。

本阶段按 `openspec/changes/add-multistep-code-interpreter-3b/` 实施。参考新版 master `D:/JavaStudy/ai-agent-master-02/ai-agent-master`；详细搬运清单见变更内 `master-migration-audit.md`。3B 默认关闭，`code_execution` 继续独立使用。本阶段代码尚未提交、推送或归档，用户审核与最终验收仍待进行。

## 已验证的完成事实

- 搬运 master 的 `CIAgent`、`FinalAnswerCheck` 和完整 `code_interpreter.yaml`，按本站会话 `inputs/`、`outputs/` 与已有 3A 本地/E2B 持久执行器适配。一次 `code_interpreter` 工具调用内部执行最多十步，模型可以依据前一步错误观察修正代码。prompt 保留 master 的步骤格式、终答判定与禁止伪造原则；路径和单文件软指令按本站多文件交付合同调整。配置优先 `code-interpreter-runtime`，再用 `deepsearch-runtime` 和已配置的通用 `research-runtime`，凭据只留在 Python 服务端。真实通用模型连接已验证。
- Python 私有 SSE 入口要求材料桥令牌、Run/会话/Tool Call 身份及授权输入清单。步骤、代码、观察有界返回，终态区分成功、取消、超时和步骤耗尽；真实 socket 断线会取消 E2B 沙箱且不交付迟到文件。Java 显式开关装配 `code_interpreter`，通过材料桥固定工作区与授权文件，校验 SSE 身份、序号和终态。步骤写入通用 Rich Runtime Fact，Live 与 Replay 使用 `code_interpreter.step.v1`；前端按该版本化合同展示步骤代码和观察。
- 成功终态仅采集本次改变的 `outputs/` 文件；Java 对文件字节与 SHA-256 再次复核，写 Content Store、批量登记 Artifact Ledger，模型仅收到已登记 Artifact ID。模型已写出的 Markdown 报告予以保留，否则用终答形成报告。失败或取消不声明文件产物。
- Python 定向回归 46 通过、2 个 live 用例默认跳过；涵盖运行错误修正、权限错误修正、取消、步骤耗尽、认证 SSE 与 3A 回归。Java 流协议、步骤事实、Replay、材料登记等定向测试通过；前端相关 16 个测试与生产构建通过。`openspec validate --strict`、`git diff --check` 通过。
- 真实本地沙箱 CSV/Excel 多步场景通过，生成汇总 CSV、PNG 图表与 Markdown 报告；真实 E2B 同场景通过。E2B 真实 socket 断线用例在远端写出启动标记后断开，沙箱失效且本地无迟到文件。
- 正式 Agent Run `86e11cd2-8302-413d-8b61-401c56210f0f` 使用上传的 CSV 与 Excel，自主选择 `code_interpreter` 并完成多步分析。CSV 两行 Ada=4、Bob=6，Excel 工作表只有表头没有数据行，结论明确排除空 Excel；Run 状态 `COMPLETED`，Live SSE 约 50 KB，Replay 含 12 条 3B 过程事件。Java 登记了本次 CSV、PNG、Markdown 等有效输出。短 Run `6d68ecc6-b567-4eb1-a3bc-5b818368491c` 的 Live 与 Replay 均有 4 条过程事件。真实 Artifact metadata、Reader 预览和下载：PNG、Markdown、CSV 均为 HTTP 200，下载字节数与登记文件一致。

## 本阶段尚未完成及完成条件

- OpenSpec 实施任务 9/9 已完成；用户代码审核、最终验收、提交、推送及归档尚未进行。完成条件由用户审核本次差异与真实验收证据后决定；不能以代码写完替代用户验收。
- 当前证据属于个人开发环境。生产 E2B 模板、网络出站、费用/资源预算、长期运行策略与部署验收沿 3A 交接继续确认；本阶段没有将开发套餐或 SDK 默认模板认作生产策略。

## 阶段外问题

- 3C 的搜索来源导入、平台原生搜索和其他来源授权桥仍按总路线单独开发。主 Agent 在一次完成后可能自主重复调用 `code_interpreter` 复核；当前 ReAct 允许这样做，3B 的多步能力不承担主 Agent 的全局工具选择优化。
- 旧管理查询 `/api/v1/admin/ledger/run-view` 在本机因 Spring 参数名反射配置返回 HTTP 500；正式 Runtime Replay 与 Artifact API 在同一验收中正常。该查询问题不属于 3B 工具链，应另行核对通用管理 API 的参数绑定。

## 已修复且不应重复挂账的中间故障

- 首次正式 Agent Run 中，Java 步骤记录对泛型 `AgentContext.getAttribute("agentId")` 调用了 `String.valueOf(char[])` 重载，抛出 `ClassCastException`。修正为 `Object` 重载并增加真实回调回归测试；重新打包后完整 Agent Run 与产物登记成功。
- 首版 3B SSE 用连接状态轮询；对照 3A 的真实断线经验后改为直接等待 ASGI `http.disconnect`。真实 E2B socket 用例确认断线后不回传文件。
- 首版报告收口会覆盖模型已写出的完整 Markdown 报告；现保留本轮实际写出的报告，只在缺少新报告时用最终答案形成报告，并有定向测试。

## 部署与回退

1. 安装 Python `requirements.txt`，确保 Java/Python 共用非空 `AI_AGENT_MATERIAL_BRIDGE_TOKEN` 和会话工作区。Java 设置 `AI_AGENT_CODE_INTERPRETER_TOOL_ENABLED=true`；Python 设置 `AI_AGENT_CODE_INTERPRETER_ENABLED=true`。默认关闭 3B；关闭 Java 开关即可停止新调用，已登记 Artifact 与 Replay 保持可读。
2. 模型可在被 Git 忽略的 `config/application.local.yaml` 的 `code-interpreter-runtime` 段提供 `model`、`api-base`、`api-key`，也可设置 `CODE_INTERPRETER_MODEL`、`CODE_INTERPRETER_API_BASE`、`CODE_INTERPRETER_API_KEY`；缺省复用现有通用模型配置。任何凭据不进入 Java 模型请求。
3. 沙箱配置沿 3A：开发本地模式需显式 `CODE_SANDBOX_BACKEND=local` 与 `AI_AGENT_CODE_EXECUTION_ALLOW_LOCAL=true`；E2B 模式使用已有本机私密配置或部署环境变量。Java 与 Python 需共享会话工作区及同一 Artifact 内容存储；本阶段未新增数据库表迁移。
