## Why

3C 真实验收中，主 Agent 将最终 Artifact ID 的交付要求下放给 `code_interpreter` 内部 Agent。内部 Agent 已读取来源并写出报告，却只能看到工作区路径，反复尝试满足尚未发生的登记结果并耗尽十步。需要明确内部分析与外层文件登记的完成边界，避免有效报告因无法收口而丢失交付。

## What Changes

- 明确 `code_interpreter` 的 `task` 只委托文件读取、分析、写入和结论；最终 Artifact ID 由工具成功结束后的登记流程返回给主 Agent。
- 使内部执行与终答判定都按上述边界理解任务，即使主 Agent 把最终 ID 要求写入 `task`，也不把尚未生成的 ID 作为内部完成条件。
- 为原失败场景补充定向回归，并验证已写文件仍经现有 Content Store / Artifact Ledger 链路登记后才向主 Agent声明 ID。

## Capabilities

### New Capabilities

- `code-interpreter-artifact-handoff`：规定内部分析完成条件与外层 Artifact ID 交付责任。

### Modified Capabilities

- 无。

## Impact

涉及 Java `CodeInterpreterTool` 的工具说明、Python `code_interpreter.yaml` 的任务与终答提示、3B 定向测试和阶段交接。沿用 master 的 CIAgent、FinalAnswerCheck、十步预算及终态后交付顺序；不改输入授权、沙箱、Artifact 登记协议或前端合同。
