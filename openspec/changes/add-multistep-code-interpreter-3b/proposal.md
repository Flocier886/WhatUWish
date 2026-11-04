## Why

3A 已能执行单次 Python 代码，但主 Agent 仍需自行反复编写、观察和修正，无法将完整数据分析委托给独立的多步代码 Agent。新版 master 已有 `code_interpreter`、`CIAgent` 和完整 prompt，可作为 3B 的主要搬运来源。

## What Changes

- 搬运 master 的多步代码分析循环、最终答案判定、模型适配、prompt 和关键测试，复用 3A 本地/E2B 执行器。
- 新增可显式启用的 `code_interpreter` Java 工具和 Python 流式入口；模型提供任务与报告名，服务端绑定会话工作区、授权输入和预算。
- 将步骤、代码、执行观察、终态与有效产物接入本站 Runtime Event/Replay、Content Store 和 Artifact Ledger；保留现有 `code_execution`。
- 用真实上传的 CSV/Excel 验证多步修正、文件交付、错误、超时及取消。

## Capabilities

### New Capabilities

- `multistep-code-interpreter`: 会话材料上的多步 Python 分析、过程观察、结果与产物交付。

### Modified Capabilities

无。

## Impact

Python 工具服务、Java Agent 工具集合、会话工作区、Rich Runtime Event、Artifact Ledger、模型运行配置及部署说明。master 的临时 URL 下载/OSS 上传不搬入本站；3C 搜索来源材料接入仍另行立项。
