## ADDED Requirements

### Requirement: 发送时解析有序文件身份
Agent 请求 SHALL 只接受本轮选中的稳定 fileId 列表；服务端 MUST 再次验证其 READY 状态、会话归属及授权，然后固定有序的本轮输入快照。文件不可用时 MUST 阻止错误的文件运行，纯文本请求不受影响。

#### Scenario: 正常选用和复用
- **WHEN** 两轮 Run 在同一已授权会话中选择同一个 READY fileId
- **THEN** 两轮各自拥有可追溯的有序输入事实，引用同一不可变文件字节，且不会再次上传或改写原上传事实

#### Scenario: 伪造或过期文件 ID
- **WHEN** 请求提交不存在、跨会话、未就绪或已移除的 fileId
- **THEN** 服务端在 Agent 读取该文件前拒绝或明确报告该项，且不会把客户端数据当作可信文件元数据

### Requirement: Run 输入事实和幂等关联
系统 SHALL 在 Run 建立后将本轮文件快照登记为输入 Artifact 或等价的不可变 Run 引用，并保留 fileId、runId、顺序、角色及安全元数据的对应关系。重复的运行入口或重试 MUST 不产生同一 Run 的重复输入事实。

#### Scenario: Run 记录输入
- **WHEN** 已验证的附加文件请求创建 Run
- **THEN** 运行账本可按 runId 找到本轮所选文件及其顺序，且这些事实不被误认作 Agent 输出交付

#### Scenario: 重试登记
- **WHEN** 相同 Run 的输入登记因重试再次触发
- **THEN** 历史仅保留一组对应事实，顺序和文件身份不变

### Requirement: Agent 可见且与实际可读状态一致的清单
系统 SHALL 在当前轮用户可见上下文中提供有界文件清单，包括显示名、类型、大小、稳定引用及可用的相对工作区路径；内部 locator、授权凭据和绝对宿主路径 MUST 不进入模型上下文。清单与工作区物化状态 MUST 一致。

#### Scenario: 可用文件
- **WHEN** 选中文件已成功物化为可读工作区文件
- **THEN** Agent 收到与实际路径一致的文件条目，并能使用工作区工具继续读取

#### Scenario: 物化失败
- **WHEN** 已选文件因内容缺失、校验失败或工作区错误而不可读
- **THEN** 运行在依赖文件前失败或给 Agent 明确不可用观察；不得仍提示该文件已经准备完毕

### Requirement: 运行与回放展示同一输入事实
后端 SHALL 向 Live、终态与 History Replay 提供一致的本轮输入文件身份、角色和安全展示字段，并与输出 Artifact 明确区分。前端 MUST 仅消费受控 Runtime/Content API，不从动态工具 JSON、内部存储字段推导文件。

#### Scenario: 历史恢复
- **WHEN** 用户刷新后进入一轮曾使用文件的历史 Run
- **THEN** 回放显示当轮使用的文件、顺序及当前可访问状态，即使该文件之后被会话移除也不篡改历史使用事实

#### Scenario: 未授权历史读取
- **WHEN** 请求者没有对应会话的文件访问授权却请求含输入文件的回放
- **THEN** 后端不泄露该文件的正文、可下载链接或内部 locator
