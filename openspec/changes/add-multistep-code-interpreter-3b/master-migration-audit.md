# 3B 新版 master 搬运核对

参考项目：`D:/JavaStudy/ai-agent-master-02/ai-agent-master`。

| master 源码 | 搬运内容 | 本站适配 |
| --- | --- | --- |
| `reactor_tool/tool/ci_agent.py` | `smolagents.CodeAgent` 多步生成、代码解析、执行观察、错误后修正、步骤输出 | 使用 3A 已有执行器；步骤事实进入本站 Rich Runtime，不复刻 master 终端日志 |
| `reactor_tool/tool/final_answer_check.py` | 每步后的模型终答判断 | 固定模型预算；JSON/模型失败可诊断，不把异常当成功 |
| `reactor_tool/prompt/code_interpreter.yaml` | 完整系统 prompt、managed_agent、规划、终答、任务模板 | 保留核心步骤与禁止伪造等规则；输入路径改为 `inputs/`，输出改为 `outputs/`；单文件软指令不阻碍图表、数据和报告共同交付 |
| `reactor_tool/tool/code_interpreter.py` | 输入摘要、模型适配、最多 10 步、流式步骤与终答、最终文件收集 | 不建一次性 URL 下载目录；Java 注入会话工作区和授权文件，复用 3A 的文件快照及 Content/Artifact 链 |
| `reactor_tool/api/tool.py`、Java `CodeInterpreterTool` | Python SSE 和 Java 工具模型合同 `task`/`fileName` | 用本站材料桥认证和 Rich Tool 投影；master Java 默认工厂未装配该工具，本站需显式开关 |
| `test_ci_agent_permission_recovery.py`、`test_code_interpreter_outputs.py`、`test_code_interpreter_api.py` | 恢复、输出、路由关键测试 | 补本站会话授权、步骤 Replay、Artifact 和断线取消测试 |

已具备：3A 本地/E2B 执行器与权限策略、会话 `inputs/`/`outputs/`、文件授权、材料桥、Content Store、Artifact Ledger、Rich Tool/Runtime Event/Replay。待新增：多步 Agent、独立模型配置读取、Python 3B SSE、Java 工具装配和步骤投影。master 的 OSS URL、临时文件服务器和 `code_interpreter` 专属旧表不搬入本站。
