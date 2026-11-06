## ADDED Requirements

### Requirement: 会话工作区宿主 CLI 调用

系统 SHALL 在会话工作区准备完成后，向 Agent 提供 `host_cli` 普通工具；工具只允许调用服务端白名单中且当前运行环境可解析的 CLI 程序，默认候选为 `twitter` 与 `rdt`。

#### Scenario: 可用平台 CLI 注册
- **WHEN** 宿主 CLI 功能已启用、当前会话工作区已准备，且白名单内至少一个 CLI 可启动
- **THEN** Agent 获得 `host_cli`，其程序名参数仅包含可启动的白名单 CLI

#### Scenario: 未安装或工作区未准备
- **WHEN** 所有白名单程序均不可用，或本轮没有已准备的会话工作区
- **THEN** 工具集合不向 Agent 暴露不可执行的 `host_cli`

### Requirement: 不经 Shell 的进程执行

`host_cli` SHALL 将模型传入的程序名与 argv 分别传给宿主进程，不得把整段参数交给 Shell；cwd SHALL 固定为当前会话工作区。系统 SHALL 支持默认/最大执行时长、输出上限及代理环境传递，并记录 stdout、stderr、退出码、执行耗时、超时和输出截断状态。

#### Scenario: 执行允许的 argv
- **WHEN** Agent 选择可用白名单程序并提交 argv
- **THEN** 进程以独立参数在会话工作区运行，工具结果向 Agent 提供原始 stdout、stderr、退出码及耗时

#### Scenario: 命令超时或输出超限
- **WHEN** 子进程超过配置时限或 stdout/stderr 超过输出上限
- **THEN** 进程被终止或输出被截断，并在结构化结果与 observation 中明确标出对应事实

#### Scenario: 可执行程序启动失败
- **WHEN** 程序在工具装配之后变得不可用或启动失败
- **THEN** 工具返回可观察的失败状态与错误输出，不伪报执行成功

### Requirement: 社交 CLI 只读调用

系统 SHALL 按 master 对 `twitter` 与 `rdt` 的既有只读命令拒绝名单拦截已知写入操作，同时保留相应 CLI 原始 stdout/stderr 和状态；系统 MUST NOT 强制搜索、帖子详情、评论读取组成固定工作流。

#### Scenario: 拒绝已知写入命令
- **WHEN** Agent 为 `twitter` 或 `rdt` 选择 master 已列出的写入类子命令
- **THEN** 命令不会启动，工具返回明确的拒绝状态

#### Scenario: 执行读取或搜索命令
- **WHEN** Agent 提交 CLI 自身支持的读取或搜索 argv 且不属于已知写入命令
- **THEN** 系统按原 argv 执行并把 CLI 原始输出交给 Agent，不要求额外的统一详情步骤

### Requirement: 工作区生成文件登记

当 CLI 在当前会话工作区新建普通文件时，系统 SHALL 复用本站 Artifact 内容、Ledger 与交付事件合同登记产物；不得将宿主绝对路径或内部存储位置暴露给 Agent 或用户。

#### Scenario: CLI 新建文件登记成功
- **WHEN** 命令在会话工作区中新建符合现有 Artifact 登记限制的普通文件
- **THEN** 工具结果提供文件相对路径和 Artifact ID，文件按本站既有可交付 Artifact 流程登记

#### Scenario: CLI 新建文件无法登记
- **WHEN** 新文件路径、大小或内容不满足现有 Artifact 登记限制，或持久化失败
- **THEN** CLI 执行事实仍被保留，observation 明确指出相对路径及未登记状态，不伪报文件已交付

### Requirement: 分阶段真实验证

4B 的实施记录 MUST 区分离线代码验证与依赖外部 CLI、平台账号和网络条件的真实平台验收。

#### Scenario: CLI 尚未安装
- **WHEN** `twitter` 与 `rdt` 尚未安装到 Java Backend 可访问的环境
- **THEN** 离线验证不得声称 X/Reddit 搜索真实成功；交接记录用户需配置的运行环境、CLI 与登录/网络条件
