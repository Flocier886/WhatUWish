## ADDED Requirements

### Requirement: 可发现的多步代码分析
系统 SHALL 在会话工作区就绪且 3B 显式启用时提供 `code_interpreter`，让内部 Agent 在一次调用中生成、执行、观察并修正 Python 代码，返回有界结论；`code_execution` 仍可独立使用。

#### Scenario: 两步修正并完成分析
- **WHEN** 首步代码失败且仍有步骤预算
- **THEN** 内部 Agent 能读取失败观察、修改代码并继续，最终返回明确状态、结论和实际步骤数

#### Scenario: 未启用或模型未配置
- **WHEN** 3B 未启用或模型配置不可用
- **THEN** 工具不可发现或明确失败，不向模型暴露密钥，也不回退到未授权的执行方式

### Requirement: 会话文件与执行边界
系统 MUST 由服务端绑定当前会话工作区和可用输入；内部执行可在工作副本上处理数据，上传原件与本地 `inputs/` 不被远端反写，最终仅采集本次有效的 `outputs/` 文件。

#### Scenario: 上传材料分析
- **WHEN** 用户授权的 CSV/Excel 已物化到当前会话
- **THEN** 内部 Agent 可多步读取和处理，产出文件可在后续步骤使用，未经授权的材料不进入远端沙箱

#### Scenario: 多文件交付
- **WHEN** 分析需要同时交付数据文件、图表和 Markdown 结论
- **THEN** 有效文件分别登记，不能因 master prompt 中单文件软指令拒绝合法交付

### Requirement: 过程、终态与取消
系统 SHALL 将有限步骤事实和最终结果绑定当前 Tool Invocation 投影到 Live/Replay；超时、耗尽步骤、执行失败和取消必须可区分，迟到结果不得登记为产物。

#### Scenario: 步骤观察与回放
- **WHEN** 内部 Agent 执行多个步骤
- **THEN** Live 与 Replay 能看到相同身份和顺序的步骤摘要、代码及有界执行观察，模型最终观察保留结论和已确认产物

#### Scenario: 中断或耗尽预算
- **WHEN** 工具请求断线、当前执行被取消或达到总预算
- **THEN** 内部循环停止或失效，返回明确终态，不在取消后交付文件

### Requirement: 可信文件交付
系统 SHALL 对本次 `outputs/` 文件和最终报告进行原字节复核，经 Content Store 与 Artifact Ledger 登记后才声明 Artifact ID，支持 Reader、下载和 Replay。

#### Scenario: 登记失败
- **WHEN** 文件持久化或 Ledger 登记失败
- **THEN** 撤回未确认的交付声明，保留有用的分析错误，不提供不可用 Artifact ID
