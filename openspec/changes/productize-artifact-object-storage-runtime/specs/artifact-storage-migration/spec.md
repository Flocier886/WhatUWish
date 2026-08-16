## ADDED Requirements

### Requirement: 旧本地 Artifact 必须在迁移期间保持可访问
系统 SHALL 在对象存储模式启用后继续注册 Local Adapter，并按照 Ledger 中的历史 `storageType` 读取旧本地 Artifact。启用 MinIO MUST 不得批量重写旧记录、把旧 key 当作对象 key，或使未迁移文件立即不可访问。

#### Scenario: 新旧 Artifact 同时存在
- **WHEN** 一个 Session 的历史 Replay 同时包含旧本地 Artifact 和新对象存储 Artifact
- **THEN** 两者通过同一公开文件服务和文件卡访问，但内部由存储路由分别交给对应 Adapter

#### Scenario: 历史本地文件物理缺失
- **WHEN** Ledger 仍指向旧本地 Artifact 但本地文件已不存在
- **THEN** Local Adapter 返回受控不可用，不尝试在 MinIO 或任意 URL 中猜测同名对象

### Requirement: 迁移必须是显式、可预检且可重复执行的运维动作
系统 SHALL 提供独立迁移入口或脚本，支持按 Artifact 或受控批次执行 dry-run、复制、验证和切换。应用启动、Run 收尾、Replay 查询和用户预览 MUST 不得隐式触发迁移。

#### Scenario: 执行 dry-run
- **WHEN** 操作者对一条或一批本地 Artifact 执行迁移 dry-run
- **THEN** 系统报告候选身份、源状态、目标 key、预计字节数和不可迁移原因，但不上传对象、不修改 Ledger

#### Scenario: 应用在 MinIO 模式重启
- **WHEN** Java 或 Python 在对象存储配置下启动且数据库存在未迁移本地 Artifact
- **THEN** 应用正常启动并保留 Local 读取能力，不自动上传、切换或删除这些历史文件

### Requirement: Ledger locator 只能在目标内容完整验证后切换
迁移 SHALL 按“解析源 locator、读取源文件、上传稳定目标、检查目标大小、校验 SHA-256、更新 Ledger”的顺序执行。任一上传或验证步骤失败时 MUST 不修改权威 `storageType + storageKey`；Ledger 更新失败时 MUST 报告目标孤儿对象并允许安全重试。

#### Scenario: 成功迁移一个 Artifact
- **WHEN** 目标对象的大小和 SHA-256 与 Ledger/源文件事实一致
- **THEN** 系统原子地把该 Artifact 的权威 locator 切换为对象存储，并保留足以回滚到旧本地 locator 的内部来源信息

#### Scenario: 目标对象校验失败
- **WHEN** 上传后的大小或 SHA-256 与源文件不一致
- **THEN** Ledger 继续指向原本地 locator，文件服务继续从 Local Adapter 读取，迁移结果标记为失败

#### Scenario: Ledger 更新前进程中断
- **WHEN** 目标对象已写入但迁移进程在权威 locator 切换前中断
- **THEN** 再次执行迁移能够识别并验证同一目标对象，幂等完成切换或报告可处理的孤儿对象

### Requirement: 迁移必须支持不删除源文件的回滚
本阶段迁移 MUST 默认保留旧本地物理文件，且不得把对象上传成功等同于本地内容可删除。回滚 SHALL 能在目标对象不可用或验收失败时把 Ledger locator 恢复为已验证的原本地引用，而不改变 Artifact 身份、Run 归属、Replay 身份或公开文件 API。

#### Scenario: 迁移后对象存储不可用
- **WHEN** 已迁移 Artifact 的 MinIO 访问在审查期间持续失败且旧本地文件仍通过校验
- **THEN** 操作者可显式回滚 locator，之后同一 `runId + artifactId` 通过 Local Adapter 恢复访问

#### Scenario: 迁移完成但未批准物理清理
- **WHEN** Artifact 已通过对象存储闭环验收
- **THEN** 旧本地文件仍然保留，本 change 不自动删除、归档或应用保留期策略

### Requirement: 迁移结果必须可审计且不得泄露存储凭证
迁移 SHALL 为每个候选输出受控结果，包括 Artifact 身份、源/目标存储类型、校验结果、切换状态和失败代码。日志和报告 MUST 不包含 secret key、访问令牌、完整凭证或可长期访问对象的 URL。

#### Scenario: 批次中部分迁移失败
- **WHEN** 同一批次包含成功、源缺失和目标不可达的 Artifact
- **THEN** 迁移分别报告每项结果，不因一项失败把其他未验证项标记成功，也不输出 MinIO 凭证
