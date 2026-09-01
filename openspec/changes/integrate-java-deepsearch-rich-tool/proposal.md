## 为什么要做

Python DeepSearch 已经提供独立 SSE 协议和最终研究结果，但 Java 当前仍将 `deep_search_tool`
按一次性 Python 工具调用处理。普通工具只能在执行结束后写入一条 Tool Invocation，无法为长任务
预先建立 `RUNNING` 身份，也无法正确消费 Python 流式协议。

## 本阶段变更

- 将 `deep_search_tool` 注册为 Java 专属 `rich_python` 工具，不再通过 `PythonToolAdapter` 调用旧同步入口。
- 增加 Rich Tool 分流、DeepSearch SSE 客户端、Python 协议读取模型和最终结果到 ReAct observation 的映射。
- 为既有 Tool Invocation Ledger 增加通用的开始/结束生命周期：开始时持久化 `RUNNING`，结束时更新同一事实为终态。
- Rich Tool 结束事实持久化成功后，再发布现有 `TOOL_RESULT` Runtime Event。

## 不在本阶段范围

- 不持久化 Python 的中间 `progress` / `artifact` 事件，不增加 `ToolProgressLedger` 或 `TOOL_PROGRESS`。
- 不进行 artifact 即时落账、artifact 实时事件、DeepSearch 专属 Replay projector 或前端卡片渲染。
- 不实现 artifact Preview / Content HTTP API。
- 不修改 `DefaultToolRunner`、`PythonToolAdapter`、`DefaultToolReplayProjector` 的普通工具职责。

## 影响

- Java 工具层新增仅服务 Rich Tool 的分流和 DeepSearch 专属实现。
- Tool Invocation 仓储增加更新能力；MySQL 与内存实现保持一致。
- 开发/测试工具配置将 `deep_search_tool` 的类型和端点切换到 Rich API。
