## ADDED Requirements

### Requirement: SSE 非终态断开后回补已提交事实
前端 SHALL 在 Live Runtime SSE 非主动取消且 Run 未知终态时，调用后端 `getRunReplay(runId)` 回补该 Run 的已提交 Runtime 事实。回补成功后，客户端 MUST 以 Replay 结果原子替换该 Run 的局部事件集合，并按稳定 Rich Progress 身份避免重复展示。

#### Scenario: SSE 在 DeepSearch 执行期间断开
- **WHEN** 已收到部分 DeepSearch Progress 的 SSE 连接异常结束且 Run 尚未终态
- **THEN** 前端 MUST 请求该 Run 的 History Replay，并使用已提交的 Progress、Tool、Artifact 和终态事实恢复本地展示

#### Scenario: 回补发现 Run 已完成
- **WHEN** History Replay 包含 `RUN_COMPLETED` 或 `RUN_FAILED`
- **THEN** 前端 MUST 以 Replay 的终态更新运行状态，而不得继续显示该 Run 正在实时连接

### Requirement: 回补不承诺中断期间的实时续订
系统 SHALL 将本阶段的断线恢复限制为历史已提交事实回补。若回补后 Run 仍未终态，前端 MUST 显示连接已断开且已回补的受控状态；系统 MUST 不假装重新订阅成功，也不得声称能收到 registry 已回收期间或之后的新 Live 事件。

#### Scenario: 回补后 Run 仍在运行
- **WHEN** `getRunReplay(runId)` 返回没有终态事件的时间线
- **THEN** 前端 MUST 保留已回补过程并显示连接已断开，而不得将 Run 标记为完成、失败或持续实时接收

### Requirement: 回补失败不丢弃已见过程
前端 SHALL 在 History Replay 请求失败时保留连接断开前已收到的 Runtime 事件，并报告受控错误。前端 MUST 不清空该 Run 的已有过程、不暴露网络原始错误内容，也不得伪造终态。

#### Scenario: 历史回补接口不可用
- **WHEN** SSE 断开后 `getRunReplay(runId)` 请求失败
- **THEN** 前端 MUST 保留已有事件并显示回补失败状态
