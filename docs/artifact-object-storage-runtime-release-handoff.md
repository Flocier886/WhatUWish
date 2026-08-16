# Artifact 对象存储运行时阶段审查交接

> **当前状态：本阶段实现与验证已完成，等待用户最终验收和提交批准。**
>
> 本文记录的是代码与验证完成事实，不代表用户已经批准提交。未经用户明确确认，不得提交、推送、归档
> OpenSpec 变更或进入下一阶段。

## 1. 本阶段目的

本阶段只改变 Artifact 的内部物理存储运行时，不改变用户文件服务合同。Python 生产 Artifact 时通过统一
Storage Port 选择 Local 或 S3-compatible Backend；Java 文件服务根据每条 Artifact Ledger 的明确
`storageType` 路由 Local 或 S3 Backend。前端继续只使用 `runId + artifactId` 请求 metadata、preview 和
download，不读取 endpoint、bucket、object key、`storageKey`、`storageRef` 或持久对象 URL。

正式职责链为：

```text
Python Artifact producer
  -> Artifact Storage facade
  -> Local / S3 write Backend
  -> Artifact descriptor
  -> Java Artifact Ledger

Java ArtifactContentAccessService
  -> Ledger / Run / visibility / authorization decision
  -> RoutingArtifactContentStore
  -> Local / S3 read Backend
  -> existing metadata / preview / download API
```

历史 Local Artifact 不会因启用 MinIO 自动迁移。迁移由独立 Java 命令显式执行，支持 dry-run、migrate
和 rollback；本阶段不自动删除本地源文件或 MinIO 目标对象。

## 2. 本地 MinIO 验收边界

- MinIO 位于用户维护的本地虚拟机，API 为 `192.168.100.128:9000`，私有 bucket 为
  `ai-agent-artifacts`；Windows 健康检查、Java/Python S3 客户端连通性和 path-style 访问已经验证。
- MinIO 容器镜像、digest、Docker 启动方式和数据卷由用户的本地开发环境自行维护，不属于应用代码，
  也不再作为本阶段完成的阻塞条件。
- 测试凭证只允许通过本地进程环境变量注入，不得写入本文、OpenSpec、应用配置、日志或公开响应。

## 3. 已验证的完成事实

- 新 DeepSearch Artifact 已由 Python 上传 MinIO，Java Ledger 记录为 `s3_object_storage` 和稳定 v1 key；
  metadata、Markdown preview 和流式 download 均成功，公开下载的大小与 SHA-256 和 Ledger/对象一致。
- 对象存储 DeepSearch 验收标识为 session `s3-artifact-clean-9b3668a49cab48d4ac7167ffcc144bbe`、
  Run `e1b7b2dd-98fa-440b-bac0-38a0f5ff04a3`、Artifact `58a76ba4353c4ab8b33c92a7683247c9`。
- Reader 真实夹具为 session `s3-reader-e2e-18a9343cb0a64ff0a66e10c97ae2e045`、Run
  `6cd32b32-4769-48ad-9af1-0df86166010e`、Artifact `4baae70c98644aee87144e4edb75ba74`；
  桌面和移动端均已验证打开、预览、目录、代码复制、下载、焦点恢复、滚动恢复、布局边界和 Console 零错误。
- 一条历史 Local Artifact 已依次完成 dry-run、migrate、公开 API 验证、rollback、本地恢复和再次
  migrate；样本 Artifact 为 `bf0781d9fd1940e2832f5469a35fc889`，Run 为
  `39ab3016-3d38-40a5-b56b-0c359b0dfbee`。全过程保留本地源和 MinIO 目标，Artifact、Run 与 Replay 身份未改变。
- 未迁移 Local Artifact 与 S3 Artifact 可同时经同一文件 API 访问；未知 `storageType` 不探测降级。
  未迁移 Local 对照样本为 Artifact `897b354252b14a05a4987c1c6f272fb2`、Run
  `c19a24f4-ed7e-48ad-b373-e7bb54aad2b6`。
- MinIO 不可达、错误凭证和对象物理缺失均返回受控失败；Python 写入不发布成功 descriptor 或虚假
  Artifact，对象存储故障不影响仍由 Local Backend 读取的历史 Artifact。
- Live、final `fileList`、metadata、Reader、download 和 History Replay 继续只以 `runId + artifactId`
  访问。公开投影不包含 `storageType`、`storageKey`、`storageRef`、endpoint、bucket、对象 URL 或正文探针。
- Python observation 中的内部 `storageKey` 只服务 ReAct 决策和 `artifact_read`；Java
  `RuntimeEventToolPresentation` 在 SSE/final/Replay 展示前清洗该信息，前端 reducer 再以白名单丢弃 locator、
  正文和持久 URL。该内部决策合同没有被误删，也没有进入浏览器持久状态。

最终回归结果：

- Java 对象存储、路由、文件访问、公开投影和迁移定向测试：`30` 项通过，`0` 失败，`0` 跳过。
- Python Artifact Storage、S3、`artifact_read` 和 DeepSearch 定向测试：`31` 项通过。
- 前端 Vitest：`23` 个测试文件、`78` 项通过；ESLint 零警告；TypeScript/Vite 生产构建成功。
- 八模块 Maven package 成功。Maven 全局 settings 的既有无效标签警告仍存在，但不影响本阶段构建结果，
  也不在本阶段扩展修复。

这些事实证明对象存储与文件服务链路可工作，不等同于宣称同一次 DeepSearch 的研究质量已经通过。

## 4. 审核后仍需处理的已知问题

以下问题是在本阶段真实验收中发现、但没有由本阶段解决的问题。它们不得在后续交接中被描述为已完成。

### 4.1 DeepSearch 真实公网页面抓取被安全检查拒绝

真实 Run `e1b7b2dd-98fa-440b-bac0-38a0f5ff04a3` 搜索到 `14` 条候选来源并尝试 `3` 次抓取，但有效
evidence 为 `0`，停止原因为 `no_verified_evidence_budget_exhausted`。抓取 observation 显示
`web_fetch 不允许访问非公网目标地址`。该 Run 的 evidence package 成功上传 MinIO，只能证明 Artifact
对象存储闭环；不能证明 DeepSearch 的真实研究结果成功。

后续 DeepSearch 修复需要诊断 DNS、重定向、代理或 SSRF 地址分类为何把 AWS/MinIO 等候选公网页面判为
非公网目标。不得为了提高成功率而直接移除私网地址、重定向链和 DNS rebinding 防护。

### 4.2 DeepSearch 内部抓取没有生成逐来源正文 Artifact

独立 `web_fetch` 工具在成功抓取后会调用 `persist_text`，把完整提取正文保存为 `web-page.txt` Artifact。
但当前 DeepSearch 的内部链路是 `ResearchContentFetcher -> EvidenceCollectionService -> FetchResult`：正文
只按上下文预算保留在内存工作集中，最后仅由 `DeepSearchService` 保存
`research-evidence-package.md`，没有为每个成功抓取来源调用 Storage Port。

因此本次三个抓取在正文提取前失败时，MinIO 中没有来源文件是符合当前运行事实的；同时必须明确，即使
后续抓取成功，现有 DeepSearch 代码也不会自动产生逐来源正文 Artifact。这与上一 Rich Tool 交接中
“抓取后的完整正文保存为真实 Artifact”的目标描述不一致，应在后续 DeepSearch 专项中恢复或重新明确
合同，并处理 source Artifact 的角色、可见性、Ledger 登记、保留期与 evidence 引用关系。

### 4.3 Artifact Reader 视觉质量尚未产品化

Reader 的打开、预览、目录、代码复制、下载、焦点恢复、滚动恢复及桌面/移动端边界已经通过功能验证，
但 Markdown 字体层级、段落间距、表格、引用和代码块排版仍不够舒适。该问题属于下一阶段前端展示优化，
本阶段不以对象存储改动顺带调整 Renderer 视觉设计。

### 4.4 Replay 的 `dataIncomplete` 语义仍需单独核定

两个新 S3 Run 的 Artifact、Tool observation、最终文本、metadata、preview、download 和 Replay 关联均可
读取，但 Replay 仍返回 `dataIncomplete=true`。当前定位是：工具选择阶段存在一条没有可展示模型文本的
LLM Ledger 记录，且最终事件使用既有 fallback selection，触发了既有 Replay 不完整规则；不是 MinIO
正文丢失或 S3 路由失败。

是否调整该标志需要从 Ledger/Replay 产品语义单独判断，不能为了让对象存储验收显示为 `false` 而放宽
不完整事实判定。本阶段保留该事实，不宣称已经解决。

### 4.5 现有开发配置仍包含明文敏感配置

当前仓库的 `application-dev.yml` 在本阶段之前已经保存数据库、中间件和模型服务等本地开发凭证。当前
对象存储实现没有把 MinIO 凭证写入仓库，但这不代表项目整体已经满足产品级 secret 管理要求。后续在
真实产品部署前必须将敏感值迁移到环境变量或受控 secret provider，并对已经进入版本历史且仍有效的凭证
执行轮换；交接和日志中不得复制具体值。

这属于项目级配置治理问题，不在本阶段顺带重构，但不能因“只是开发配置”而从风险记录中消失。

### 4.6 既有 DeepSearch Replay 仍使用 Java `record`

`DeepSearchRuntimeReplayProjector.DeepSearchRuntimeReplayProjection` 是前一 Rich Tool 阶段留下的 Java
`record`，不属于本阶段新增的迁移结果类；本阶段新增 Java 类型已经遵守“使用普通类、不新增 record”的
约定。该既有类型仍与当前项目编码偏好不一致，应在处理 Replay 语义或进行相关代码审核时改成职责明确的
普通 Java 类，并补回对应回归，不能误称为本阶段已经清理。

## 5. 本阶段剩余状态

OpenSpec 实现与验证任务已经完成。当前只剩用户拥有的验收与版本控制决策，不属于继续编码的隐藏待办：

- 用户确认当前代码、真实效果和本文记录满足本阶段目标。
- 用户明确授权后再创建提交、推送阶段分支并归档或同步 OpenSpec；当前仍保持未提交、未推送、未归档。
- 用户批准第三阶段完成后，再为下一小阶段单独设计范围，不把第四节问题偷偷并入本阶段。

### 5.1 配置与恢复方式

- Python 新 Artifact 写入由 `AI_AGENT_ARTIFACT_STORAGE_TYPE` 明确选择；未配置时继续使用
  `local_artifact_storage`，对象模式使用 `s3_object_storage`，缺少必要 S3 配置时 fail closed。
- Java 文件服务按每条 Ledger 的 `storageType` 同时保留 Local 与 S3 Backend。即使 Python 暂时切回 Local，
  Java 仍应保持 S3 读取配置，以继续交付已经迁移或原生写入对象存储的历史 Artifact。
- MinIO 暂时不可用时，可将 Python active write type 切回 Local 并重启 Python Runtime，避免新写入继续失败；
  这不会自动改写已有 S3 Ledger，也不会让已有 S3 Artifact 在 MinIO 恢复前变成可访问。
- 单条迁移需要回退时，显式启用迁移命令并使用 `rollback + artifactId`。服务会验证保留的本地源和 hash，
  再以乐观条件恢复 Local locator；不会删除 MinIO 对象。
- rollback 在 Ledger 更新后若本地路由后置检查失败，会尝试把 Ledger 补偿回原 S3 locator。补偿成功返回
  `rollback_post_check_failed_reverted`；若有并发更新导致补偿冲突，则返回
  `rollback_post_check_failed_compensation_conflict`，并明确报告最终仍为 Local，避免失败结果与真实 Ledger 状态不一致。

## 6. 最终验收时不得忽略的风险点

用户已经粗审核心 Java Domain、迁移层和 Python Storage 代码；“测试通过”仍不能替代最终架构质量判断。
最终确认时至少检查以下内容：

- Python `ArtifactStorageBackend`、Local/S3 Backend、runtime registry 与模块级 facade 是否各自只有一个明确
  责任，工具层是否仍存在自行理解存储厂商或重复构造 locator 的逻辑。
- Java `ArtifactContentAccessService` 是否只拥有 Ledger、Run、可见性和授权决策；
  `RoutingArtifactContentStore` 是否只按明确 type 路由；Local/S3 Backend 是否只负责物理内容操作。
- `ArtifactContentStoreBackend` 与迁移专用写入 Port 是否确有方向差异，是否存在名称相近、责任重叠或只转发
  一层而没有价值的接口和实现。
- `artifact/migration` 下候选、结果、命令和服务普通类是否数量合理；状态和错误字段是否可以收敛，是否存在
  为每个分支创建一个相似对象的臃肿设计。
- Spring 配置是否保证 Router 是领域读取 Port 的唯一注入实现，S3 未启用时不会产生歧义，启用后仍保留
  Local 历史读取能力。
- 迁移的源校验、目标校验、乐观条件更新、rollback 和孤儿对象报告是否保持事务边界清晰；普通启动、Run
  收尾、Replay 和用户文件访问不得隐式触发迁移。
- 新增异常映射、日志和 DTO 是否泄露 endpoint、bucket、object key、`storageKey`、`storageRef`、正文或
  secret；内部可诊断性也不能依赖把完整 locator 打进生产日志。

如果审核发现职责重复、抽象没有价值或命名不能说明边界，应先做减法并补相应测试，再继续最终验收。不能
因为已经执行过真实 MinIO 测试，就把架构问题推迟到下一阶段。

## 7. 不列为遗留问题的开发中间故障

以下问题已经在本阶段实现过程中修复并有回归覆盖，不进入后续待办：DeepSearch 最终结果集合超过模型
上限、Runtime 展示未清洗新增内部 `storageType`、移动端 E2E 在入场动画期间误判视口越界、故障验收脚本
按中文异常文本精确比较造成的假阴性，以及 rollback 在 Ledger 已切回 Local 后发生后置检查失败却没有恢复
原 S3 locator 的非对称状态。后续只需保留对应测试，不应把这些已修复问题重复包装成新阶段任务。

## 8. 当前用户审核停点

1. 核对本文第三节的完成事实、第四节的阶段外问题和第五节的恢复方式是否符合预期。
2. 重点复核 Python Port/Backend/registry、Java Access Service/Router/Backend 以及迁移服务是否职责清晰、
   是否存在相似责任或不必要对象。
3. 用户确认代码和效果后，明确授权创建提交和推送阶段分支；在此之前不得自动提交。
4. 第三阶段提交完成后，再进入下一阶段前端展示优化的独立设计与开发。
