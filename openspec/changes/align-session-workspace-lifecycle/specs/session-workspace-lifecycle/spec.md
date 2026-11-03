## ADDED Requirements

### Requirement: 会话工作区跨 Run 连续
系统 SHALL 按同一已授权 sessionId 复用稳定工作区；Run 结束 MUST 保留工作文件，并释放当前运行的上下文和占用。用户上传原字节和已登记 Artifact 的内容 SHALL 与可修改的工作区副本分离。

#### Scenario: 第二轮继续读取
- **WHEN** 第一轮在工作区生成文件，第二轮使用同一会话且未重复选用附件
- **THEN** Agent 能经 workspace 列举和读取第一轮留下的文件，Java/Python 材料工具可使用同一路径

#### Scenario: 不同会话隔离
- **WHEN** 两个会话各自在工作区写入同名相对路径
- **THEN** 两者得到不同目录，不能按另一会话的工作区路径读取文件

### Requirement: 本轮引用与会话可用文件分离
系统 SHALL 只将本轮选中的 READY fileId 登记为该 Run 的 input Artifact 并列入当前用户消息；此前已进入会话工作区且仍有效的文件 SHALL 可按需发现，不要求重复上传或本轮再次选择。首次物化和重复选用 MUST 保持稳定文件身份与原始字节。

#### Scenario: 旧输入不重新选择
- **WHEN** 第一轮选用文件 A，第二轮未提交 A 的 fileId
- **THEN** 第二轮没有新的 A input Artifact，但 workspace 与材料工具仍能读取会话工作区中的 A

#### Scenario: 再次明确引用
- **WHEN** 第二轮再次选用同一 READY fileId
- **THEN** 本轮生成独立 input 事实，并复用同一稳定工作区路径，不覆盖既有输出或上传原字节

### Requirement: 旧文件移除与工作区回收
系统 SHALL 在会话文件软移除后阻止新 Run 和工作区工具继续使用其输入副本；会话目录过期且无活动运行时 SHALL 可回收，历史已登记 Artifact MUST 保持受控访问语义。

#### Scenario: 移除后不可读
- **WHEN** 文件 A 已在会话目录中物化，用户随后软移除 A
- **THEN** 新 Run 不得列举或读取 A 的输入路径；此前 Run 的 input 事实保持可回放

#### Scenario: 回收会话目录
- **WHEN** 文件会话过期且没有活动 Run
- **THEN** 工作区目录可被安全删除，已登记 Artifact 的下载不依赖该目录

### Requirement: 工作副本与交付快照分离
系统 SHALL 允许在 `outputs/` 跨轮继续修改工作文件；每次显式登记 SHALL 保存当时的不可变内容版本。对用户原始输入的文本编辑 MUST 产生可识别的工作副本，不能悄悄改写上传原件。

#### Scenario: 继续编辑已交付文件
- **WHEN** 第一轮登记 `outputs/report.md`，第二轮继续编辑并再次登记
- **THEN** 两轮 Artifact 分别下载到各自登记时的字节，工作区保留第二轮最新内容

#### Scenario: 编辑输入文件
- **WHEN** Agent 对已物化的文本输入执行编辑
- **THEN** 工具返回 `outputs/` 下的工作副本路径，原始上传内容与既有 input Artifact 不变

### Requirement: 同会话写入不相互覆盖
系统 SHALL 阻止同一会话中两个活动 Run 同时修改共享工作区，并在成功、失败及中断时释放本轮占用。

#### Scenario: 第二轮并发开始
- **WHEN** 会话已有运行中 Run，又请求启动另一 Run
- **THEN** 第二个 Run 在写入共享目录前收到明确错误，不覆盖第一轮文件
