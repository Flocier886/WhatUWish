# ReAct 工具恢复语义与 Observation 标准化设计

## 1. 设计目标
本次设计的重点不是替模型做决策，而是把工具执行结果翻译成更利于模型恢复决策的输入。

需要同时满足：
- 不破坏现有 ReAct 主链路和 Skill 子空间执行模型
- 尽量复用现有 `ToolExecutionResult` 作为统一结果载体
- 让主链路、skill 子空间、ledger 同步受益
- 为第二阶段的上下文治理提供高质量输入基础

## 2. 设计原则
### 2.1 先归一，再压缩
第一阶段只解决“tool observation 输入质量”，不直接进入 run 内上下文裁剪与多层记忆治理。

### 2.2 主入口放在 ToolRunner
`DefaultToolRunner` 是所有工具执行结果的统一出口，因此恢复语义的推断和 observation 摘要生成放在这里最合适。

### 2.3 原始结果与恢复摘要分层
保留原始 `outputData` / `rawPayload` 作为技术细节，同时新增面向 LLM 的恢复友好摘要，避免把过多底层噪声直接灌进 prompt。

### 2.4 兼容现有链路
主链路与 skill 子空间不需要理解所有底层 payload，只要统一读取“优先 observation 文本”即可。

## 3. 三层结果模型
```text
L1 原始工具返回
  PythonToolResultPayload / SkillExecutionResult / String / Exception

L2 统一执行结果
  ToolExecutionResult

L3 恢复友好的 Observation
  给下一轮 think 消费的标准摘要
```

## 4. ToolExecutionResult 语义扩展
### 4.1 新增能力
- `getObservationSummary()`
- `getPreferredObservationText()`
- `putAttribute(...)`
- `attributeEquals(...)`

### 4.2 Observation 取值优先级
```text
attributes.observationSummary
  -> outputText
  -> errorMessage
```

这样可以在不破坏旧字段兼容性的前提下，让新链路直接消费更高质量的 observation。

## 5. 恢复语义字段设计
统一写入 `ToolExecutionResult.attributes`：

- `resultKind`
  - `success`
  - `failure`
  - `partial_success`

- `failureType`
  - `not_found`
  - `invalid_argument`
  - `permission_denied`
  - `timeout`
  - `empty_result`
  - `dependency_unavailable`
  - `unknown`

- `retryable`
  - `true`
  - `false`

- `target`
  - 当前执行主要针对的目标，例如路径、artifact 名称、skill 名称、搜索词

- `recoverHint`
  - 给下一轮决策使用的轻量建议，例如：
    - `try directory_list or file_search to locate the real file path`
    - `check required arguments and retry with valid values`

- `observationSummary`
  - 面向 LLM 的标准摘要文本

## 6. DefaultToolRunner 改造
### 6.1 统一 payload 归一
维持当前对以下来源的归一处理：
- `PythonToolResultPayload`
- `SkillExecutionResult`
- 普通 `Object/String`
- 异常分支

### 6.2 恢复语义补齐
在工具执行结果生成后统一调用恢复语义补齐逻辑，包含：
- `resultKind`
- `failureType`
- `retryable`
- `target`
- `recoverHint`
- `observationSummary`

### 6.3 失败分支也必须标准化
补齐两个此前容易漏掉的路径：
- tool 不存在时的 `tool_not_found`
- `tool.execute(...)` 抛异常时的 `tool_execute_error`

这两个分支也必须生成可恢复的标准摘要，并进入 ledger。

### 6.4 partial_success 判定
第一阶段优先覆盖“成功但没有有效结果”的常见文件类工具：
- `file_search` 的 `matches` 为空
- `directory_list` 的 `entries` 为空

这类结果保持 `success=true`，但标记为：
- `resultKind=partial_success`
- `failureType=empty_result`

## 7. 主链路与 Skill 子空间改造
### 7.1 ReAct 主链路
在写入 `LlmMessage(role=TOOL)`、构建 `lastObservation`、日志预览时，优先使用：
`executionResult.getPreferredObservationText()`

### 7.2 Skill 子空间
SkillExecutor 内部 tool 调用后的 TOOL message 与中间 observation 也统一使用：
`toolResult.getPreferredObservationText()`

这样 skill 子空间里的恢复表现会与主链路保持一致。

## 8. Ledger 持久化
### 8.1 ext 保存
`LedgerRecordingService.buildToolExt(...)` 已经会保存 `result.getAttributes()`，
因此恢复语义字段会自动落库，无需新增专门的数据通道。

### 8.2 摘要统一
`responseSummary` 与 tool_result artifact 的 `contentSummary` 统一改为使用：
`result.getPreferredObservationText()`

这样在 run view、调试、回放中，看到的是更适合阅读与分析的摘要，而不是原始低质量报错。

## 9. 覆盖范围
第一阶段优先覆盖以下关键工具语义：
- `file_read`
- `directory_list`
- `file_search`
- `artifact_read`
- `artifact_save`
- `skill_execute_tool`

对未细化的工具统一回退到：
- `failureType=unknown`
- 通用 `recoverHint`

## 10. 测试设计
### 10.1 ToolRunnerTest
覆盖：
- Java tool 成功结果
- 缺失 tool 的失败摘要
- Python tool 的 `not_found` 映射
- `file_search` 空结果的 `partial_success`
- skill payload 投影

### 10.2 SkillExecuteToolTest
覆盖：
- skill 子空间正常执行
- 第二轮 `toolAsk` 中能看到标准化的 TOOL observation，而不是原始错误文本

### 10.3 LedgerFactServiceTest
覆盖：
- tool ledger ext 中保留 `failureType` / `retryable` / `observationSummary`

## 11. 预期收益
完成本次改造后，系统将获得：
- 更稳的工具失败恢复输入
- 更一致的工具 observation 语义
- 更干净的 prompt 注入内容
- 可直接复用到 memory / replay / 分析的 ledger 元信息
- 对未来新 agent、新 tool、新 skill 更友好的共享基础层
