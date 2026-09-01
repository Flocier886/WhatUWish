# 数据模型：实时运行输出工作台

本模型只描述浏览器的展示投影，不替代 domain ledger、artifact 或 memory 模型。

## RuntimeStreamConnection

一次提交请求建立的、可取消的 SSE 响应连接。

| 字段 | 说明 | 规则 |
|------|------|------|
| `runId` | 服务器预分配的运行标识 | 来自响应头；后续事件必须完全一致 |
| `requestId` | 请求关联标识 | 来自响应头；后续事件必须完全一致 |
| `sessionId` | 前端提交会话标识 | 与请求体和事件一致 |
| `agentId` | 被选择 Agent 标识 | 与请求体和事件一致 |
| `state` | `CONNECTING`、`STREAMING`、`COMPLETED`、`FAILED`、`DISCONNECTED` | 终态不可被普通事件回退 |
| `abort` | 取消未结束请求的能力 | 取消后停止读取并释放响应体 |

状态转移：`CONNECTING -> STREAMING -> COMPLETED|FAILED`；任意未终态可转 `DISCONNECTED`；终态不可转回运行中。

## RuntimeEvent

沿用 `Runtime Event v1`。前端只接受 schema 版本为 `v1`、关联字段完整、sequence 为正数的事件。按 `eventId` 去重；相同 sequence 的不同事件记为数据完整性问题，不覆盖既有事件。

| 事件 | 用户展示职责 | 不做的事 |
|------|--------------|----------|
| `RUN_STARTED` | 建立运行中上下文与任务回显 | 不展示内部执行参数 |
| `RUN_STATUS` | 显示简洁进度状态 | 不替代模型或工具详情 |
| `LLM_RESPONSE` | 显示 Agent 已产出的文本内容 | 不宣称为 token 级传输 |
| `TOOL_RESULT` | 显示工具名、成功/失败、摘要和按需详情 | 不解析工具私有 JSON |
| `ARTIFACT_CREATED` | 显示安全元数据引用 | 不展示 storage ref、URL 或正文 |
| `RUN_COMPLETED` | 显示最终摘要 | 不额外推断产物内容 |
| `RUN_FAILED` | 显示失败原因与错误码（如存在） | 不伪装为成功结束 |

## PresentationQueue

仅用于控制已到达信息的视觉呈现节奏。

| 字段 | 说明 | 规则 |
|------|------|------|
| `eventId` | 所属事实事件 | 与 RuntimeEvent 一对一关联 |
| `fullText` | 已从事件得到的完整文本 | 不可被队列修改 |
| `revealedLength` | 已绘制字符数 | 单调递增，最大为全文长度 |
| `pendingActivities` | 等待淡入的活动事件标识 | 不改变 reducer 中的事件事实 |
| `isSettled` | 是否完成视觉呈现 | 终态和用户切换 Run 时可立即完成 |

## FollowLatestState

会话滚动控制状态。

| 字段 | 说明 |
|------|------|
| `isNearBottom` | 用户是否正在浏览最新输出区域 |
| `hasUnreadOutput` | 用户离开底部后是否出现新输出 |
| `followRequestVersion` | 合并多个更新的滚动请求版本 |

当 `isNearBottom=true` 时允许平滑跟随；否则设置 `hasUnreadOutput=true`，由用户触发返回最新。
