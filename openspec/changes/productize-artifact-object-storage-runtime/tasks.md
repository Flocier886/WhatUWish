## 1. 实现前审计与依赖冻结

- [x] 1.1 查询真实 Artifact Ledger 中 `local_artifact_storage`、`storageKey`、`storageRef`、`fileHash`、软删除与文件大小分布，确认 `storageRef` 是否可作为迁移回滚来源并记录候选单条 Artifact
- [x] 1.2 记录用户虚拟机 MinIO 的健康状态、私有 bucket `ai-agent-artifacts` 和 Windows 到 `192.168.100.128:9000` 的连通性；容器镜像与运行方式由用户的本地开发环境自行维护，不把部署细节或凭证作为应用验收阻塞项写入仓库或日志
- [x] 1.3 审计父/基础设施 Maven 与 Python 依赖，按最小范围固定 Java S3-compatible 客户端和 boto3 版本，不引入无关云服务模块
- [x] 1.4 冻结 Java/Python 共用的 S3 配置语义、环境变量、默认值、超时和 secret 脱敏规则，明确 Local 默认与 S3 缺配置 fail closed 行为
- [x] 1.5 核对 `storageRef` 真实语义；若与设计中的迁移源用途冲突，先更新 proposal/design/specs 再继续实现

## 2. Java 存储路由与本地兼容

- [x] 2.1 为内部存储类型建立集中常量或值对象，并将普通 Java 类 `ArtifactContentLocator` 扩展为 `storageType + storageKey + storageRef`，不得使用 Java `record`
- [x] 2.2 增加独立 Store Backend SPI 与精确 `storageType` 映射的 Routing `ArtifactContentStore`，保证它是 `ArtifactContentAccessService` 的唯一注入入口且未知类型受控失败
- [x] 2.3 将 `LocalArtifactContentStore` 重构为本地 Backend，保持根目录约束、路径穿越防护、inspect、有界 preview 和流式 download 的既有行为
- [x] 2.4 调整 `ArtifactContentAccessService` 从 Ledger 构造带 storageType 的 locator，保持账本、Run 归属、软删除、可见性和授权决策先于 Store 调用
- [x] 2.5 增加路由、Local Backend 和 Content Access 测试，覆盖本地命中、对象类型分派、未知/空类型、非法 key、物理缺失、软删除和无权限不触达 Store
- [x] 2.6 扩展 Live/final/Replay/metadata 投影回归，证明内部 storageType/locator 变化不进入公开 DTO 且不改变 `markdown/v1` capability

## 3. Python Artifact 存储 Port 正式化

- [x] 3.1 抽取 Python `ArtifactStorageBackend` 与统一 facade，把 `persist_text`、`persist_bytes`、`persist_file`、inspect、受控读取和 artifactId key 解析收敛为明确职责
- [x] 3.2 将现有本地文件逻辑迁入 Local Backend，保持分区、原子替换、路径长度、文件名清洗、SHA-256、旧 key 解析和现有测试兼容
- [x] 3.3 为 `StoredArtifact` 增加 `storage_type`，让 DeepSearch、`artifact_save`、`file_write`、`web_fetch` 和 `skill_script_runner` 从存储结果填充 descriptor，不再写死 `local_artifact_storage`
- [x] 3.4 实现 Python active write type 与 Backend registry 配置，Local 默认可用，S3 模式缺少必要配置时明确失败且不得静默回写本地
- [x] 3.5 扩展 `artifact_read` 正式参数与 observation，携带可选 `storageType` 并按明确类型路由；未提供时只使用 active write type，不跨 Backend 探测
- [x] 3.6 为 Local 模式补齐 Python 全量回归，覆盖所有 Artifact 生产工具、DeepSearch、artifactId/storageKey 决策读取、路径安全和存储失败 observation 质量

## 4. S3-compatible 写入与读取 Adapter

- [x] 4.1 在 Java/Python 分别实现并用合同测试锁定 `{optionalPrefix}/v1/artifacts/{artifactId}/content` key builder，拒绝非法 artifactId、绝对路径、文件名和 bucket 扫描依赖
- [x] 4.2 实现 Python S3 Backend 的 bytes/text 上传、文件流式上传、Head 校验、受控 range/read、artifactId 直接解析和异常映射
- [x] 4.3 在 Python 上传对象 metadata 中保存受控 artifactId、MIME 与 SHA-256，并验证运行时不把 ETag 当作文件 hash
- [x] 4.4 增加 Python S3 单元测试，覆盖成功上传、相同 artifactId/key 重试、Head 大小不一致、对象缺失、连接失败、凭证错误和不发布虚假 Artifact
- [x] 4.5 在 Java Infrastructure 增加受控 S3 配置与 client 工厂，支持 endpoint override、bucket、region、path-style、prefix、超时和凭证脱敏
- [x] 4.6 实现 Java S3 Store Backend：HeadObject inspect、有界 preview、ResponseInputStream download 和统一受控异常，不生成 presigned URL
- [x] 4.7 增加 Java S3 Backend 单元测试，覆盖大小、range、流关闭、超限、对象缺失、服务异常、认证失败和错误信息零 locator/凭证泄露
- [x] 4.8 增加显式环境驱动的 Java/Python MinIO 集成测试，未配置时默认 skip，避免普通测试绑定个人虚拟机

## 5. 旧本地 Artifact 迁移与回滚

- [x] 5.1 为 Artifact Repository 增加按当前 storageType/key 乐观条件更新 locator 的最小方法，保证单条迁移切换原子且不改变 Artifact/Run/Replay 身份
- [x] 5.2 新增迁移候选、dry-run、成功、跳过、失败和 rollback 的普通 Java 结果类与专用迁移写入 Port，不使用 Java `record`
- [x] 5.3 实现迁移服务的候选过滤和 dry-run，限制为未软删除、visible、output、本地类型且 locator 完整的 Artifact，不上传或修改 Ledger
- [x] 5.4 实现单条 migrate：源 inspect/流式 SHA-256、目标稳定 key 上传、Head 与目标流式 SHA-256 验证、条件更新 Ledger、路由后检查和逐项结果报告
- [x] 5.5 实现显式 rollback：验证保留的本地源与 hash，条件恢复本地 storageType/key，不删除 MinIO 对象或改变公开 Artifact 身份
- [x] 5.6 提供无公共 HTTP API 的显式命令入口，支持 dry-run/migrate/rollback 和受控 batch 上限；普通应用启动、Run 收尾和 Replay 查询不得触发迁移
- [x] 5.7 增加迁移测试，覆盖 dry-run 零写入、成功切换、目标校验失败不改 Ledger、条件更新冲突、进程中断后幂等重试、孤儿对象报告、rollback 和部分批次失败
- [x] 5.8 确认迁移与对象模式不会调用当前本地过期扫描清理，不自动删除源文件、目标对象或软删除 Artifact 的物理内容

## 6. 真实闭环、回归与审查交接

- [x] 6.1 在 Local 模式运行 Python 全量测试、Java Artifact/Runtime/Replay 定向测试和八模块 package，确认重构前后行为等价
- [x] 6.2 使用用户 MinIO 环境分别从 Python 和 Java 对同一探针执行 Put/Head/Get/stream-close，核对 endpoint、bucket、path-style、size 和 SHA-256 一致
- [x] 6.3 以 S3 模式运行新的真实 DeepSearch，验证 Python 只在对象上传成功后发布 Artifact，Java Ledger 记录 `s3_object_storage + v1 key`
- [x] 6.4 验收新对象 Artifact 的 Live -> final fileList -> metadata -> Reader preview -> download -> History Replay，确认前端生产代码与 `runId + artifactId` 调用方式不变
- [x] 6.5 选择审计通过的一条真实本地 Artifact，依次执行 dry-run、migrate、公开 API 验证、rollback、本地恢复和再次 migrate，整个过程保留两端物理内容
- [x] 6.6 同时展示未迁移本地 Artifact 与新对象 Artifact，验证 Store Router 精确分派、History Replay 一致且未知 storageType 不探测降级
- [x] 6.7 模拟 MinIO 不可达、对象物理缺失和错误凭证，确认新 Artifact 写入 fail closed、文件服务受控失败、旧本地 Artifact 仍可访问且无虚假成功事实
- [x] 6.8 审计 Python observation、Java 日志、SSE、final、Replay、metadata、错误响应和浏览器状态，确认 secret、endpoint、bucket、object key、storage locator、持久 URL 和正文探针零越界
- [x] 6.9 运行前端全量 test、lint、build 与现有 Artifact Reader 桌面/移动 E2E，确认对象存储切换没有引入前端生产分支、布局回归或 Console 错误
- [x] 6.10 更新 `AGENTS.md` 和第三阶段 release handoff，记录合同、配置、MinIO 真实验收标识、迁移/回滚结果、未完成治理边界和恢复步骤，但不记录凭证
- [x] 6.11 运行 `git diff --check`、`openspec validate productize-artifact-object-storage-runtime --strict` 和 apply 状态核对，确认全部任务与实现一致
- [x] 6.12 实现和测试完成后停止，向用户报告代码、真实效果、迁移事实、残余风险和审查入口；未经用户明确确认不得创建提交或推送远端
