## ADDED Requirements

### Requirement: Artifact 内容定位必须显式携带存储类型
系统 SHALL 在 Artifact Content Access Service 与存储 Adapter 之间使用包含 `storageType`、`storageKey` 和兼容引用的内部 locator。`storageType` MUST 由已登记的 Artifact Ledger 事实提供，系统不得依据路径分隔符、URL scheme、文件扩展名、工具名或 key 内容猜测存储来源。

#### Scenario: 路由本地 Artifact
- **WHEN** 可交付 Artifact 的 `storageType` 是已支持的本地存储类型且 `storageKey` 有效
- **THEN** 存储路由器仅将该 locator 交给 Local Adapter，并保持既有预览和下载行为

#### Scenario: 路由对象存储 Artifact
- **WHEN** 可交付 Artifact 的 `storageType` 是已支持的 S3-compatible 类型且 `storageKey` 有效
- **THEN** 存储路由器仅将该 locator 交给对象存储 Adapter，且不把 endpoint、bucket 或凭证加入 locator 的公开投影

#### Scenario: 收到未知存储类型
- **WHEN** Artifact Ledger 包含缺失或未注册的 `storageType`
- **THEN** 文件服务以受控 `UNAVAILABLE` 结果 fail closed，不回退到任意 Adapter、URL 或本地路径探测

### Requirement: 对象 key 必须是版本化且与运行路径解耦的稳定内部身份
新对象存储 Artifact SHALL 使用由系统分配的 `artifactId` 派生的版本化 object key，object key MUST 不依赖原始文件名、本地绝对路径、Windows/Linux 路径规则或需要列举 bucket 才能恢复的 session/run 目录扫描。相同 Artifact 的同一次上传重试 MUST 定位同一目标 key。

#### Scenario: 为新 Artifact 分配对象 key
- **WHEN** Python 存储运行时准备持久化一个已分配 `artifactId` 的新 Artifact
- **THEN** 它生成符合已发布版本规则的稳定 object key，并将逻辑文件名只作为 Artifact 元数据保存

#### Scenario: 仅使用 artifactId 决策读取
- **WHEN** Agent 的 `artifact_read` 在对象存储模式下只收到有效 `artifactId`
- **THEN** 存储运行时通过确定性 key 规则或受控引用解析直接定位对象，不递归列举 bucket 或猜测文件名

### Requirement: 存储来源不得改变公开文件服务合同
系统 SHALL 继续使用现有 `runId + artifactId` metadata、preview 和 download API 作为用户文件访问入口。Runtime Event、最终 `fileList`、History Replay、错误响应和前端 Artifact 状态 MUST 不包含 `storageType`、`storageKey`、`storageRef`、bucket、endpoint、凭证、对象 URL 或持久签名 URL。

#### Scenario: 对象存储 Artifact 进入 Live 与 Replay
- **WHEN** 一个由 MinIO 保存的 Artifact 被投影到 Live、最终交付和 History Replay
- **THEN** 用户只看到既有文件身份、访问状态、capability 和版本化 preview descriptor，不能区分底层存储厂商或取得内部 locator

#### Scenario: 对象存储访问失败
- **WHEN** Adapter 因对象缺失、认证失败或存储服务不可达而失败
- **THEN** 文件服务返回既有受控访问错误，不输出 SDK 异常、endpoint、bucket、object key 或凭证

### Requirement: 存储路由不得接管账本与授权职责
Artifact Content Access Service SHALL 继续在调用存储路由前验证 Artifact、Run 归属、软删除、可见性、角色和访问主体。存储路由与 Adapter MUST 只处理内部 locator 对应的物理内容，不得决定用户权限或修改 Ledger 事实。

#### Scenario: 软删除对象仍然存在
- **WHEN** Artifact Ledger 已软删除但 MinIO 中的物理对象仍然存在
- **THEN** 文件服务在调用对象存储前返回 `NOT_FOUND`，不得因对象可读取而绕过 Ledger 决策
