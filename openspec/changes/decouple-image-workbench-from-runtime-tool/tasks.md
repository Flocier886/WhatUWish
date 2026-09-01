## 1. 数据模型与兼容迁移

- [x] 1.1 审计本地已部署 `image_generation_execution` 的实际约束和既有图片执行数据，编写带中文注释的兼容 ALTER 迁移：增加 `execution_source`、回填 `AGENT_RUNTIME`、放宽 `tool_invocation_id` 非空约束、保留 FK/唯一约束，并建立工作台来源/会话/时间分页索引。
- [x] 1.2 扩展 Image execution Entity、PO、MyBatis Mapper、Repository 与内存 Repository，使其支持来源字段、按来源/会话分页查询和工作台 execution 的稳定读写；保持既有按 Tool Invocation 查询兼容。
- [x] 1.3 为数据库映射和 Repository 增加定向测试，覆盖历史 Runtime 行兼容、多个 `NULL tool_invocation_id` 工作台行、来源隔离、稳定分页顺序及输入 Artifact 有序关系。

## 2. 共享图片执行内核与两类适配器

- [x] 2.1 对照 master 的 `IImageGenerationExecutionKernel` 与当前 `ImageGenerationTool`，抽取最小 Java 共享图片执行内核：复用受控 start request、HTTP stream client、版本/顺序/终态校验、图片结果一致性和长任务错误收口，不改写 Python `image_generation` 主链。
- [x] 2.2 将 `ImageGenerationTool` 调整为 Agent Runtime 适配器：保留当前 Run 输入授权、Tool Invocation、Runtime Fact、Live、Replay、Artifact Runtime 登记和 LLM observation，并改由共享内核执行。
- [x] 2.3 建立最小工作台 Artifact 登记能力，复用现有 Artifact Storage、MIME/大小/hash 校验、物理 inspect、preview/download 和软删除降级；支持以 workbench executionId 作为 Artifact 访问 scope，不依赖 Tool Invocation 或 Agent Run。
- [x] 2.4 重构 `WorkbenchImageGenerationExecutionService` 为工作台适配器：上传并登记 reference/mask input Artifact、创建 `WORKBENCH` execution、调用共享内核、登记 output Artifact、更新 execution 终态并构造受控结果 DTO；删除对 AgentContext、ToolCollection、LedgerFactService、Runtime Run 与 `executeRich` 的依赖。
- [x] 2.5 添加后端定向测试，证明工作台成功/失败路径不写 Tool Invocation、Runtime Event、Runtime Replay 或 RunLedger，同时保留 input/output Artifact、execution 终态、错误处理和部分已登记输出的正确语义。
- [x] 2.6 增加或更新 Agent 图片 Rich Tool 定向回归，确认 Agent 文生图/图片 Artifact 编辑仍使用相同内核，且 Tool Invocation、Live、Replay、`image/v1` 交付与 observation 未回归。

## 3. 工作台 API、内容访问与历史

- [x] 3.1 将现有图片工作台 `ResponseBodyEmitter` Runtime 入口替换为直接 multipart 长请求 API，返回 executionId、状态、受控摘要、参数计数、Artifact 身份与能力；为超时、校验失败和上游失败定义稳定受控响应。
- [x] 3.2 新增工作台 history API，按 sessionId、分页参数和 `WORKBENCH` 来源返回 execution 批次、输入计数、输出 Artifact 身份、状态和时间；禁止通过 Agent Run/Replay/agentId 查询工作台历史。
- [x] 3.3 为工作台 Artifact 提供以 executionId 表达 scope 的 metadata/preview/download 路由或等价受控 DTO，内部复用 ArtifactContentAccessService；确保公开响应不出现 locator、对象 key、上游 URL 或 Base64。
- [x] 3.4 为工作台生成、编辑、失败、history 分页、Artifact 不可用/软删除和 Runtime/工作台同 session 隔离补充 Controller/Application 集成测试。

## 4. 工作台前端体验收口

- [x] 4.1 定义工作台专属前端 DTO、API data source 和分页 history hook，移除 `RuntimeDataSource.startImageGenerationRun`、Runtime Console 与 `loadReplay` 在图片工作台中的主路径使用。
- [x] 4.2 将工作台提交交互改为本地“用户请求 + 生成中结果项 + 成功画廊/失败项”状态，保留参考图队列、尺寸读取、Canvas 遮罩、擦除、清空与安全 multipart 上传，不保存图片 Base64 或模型配置。
- [x] 4.3 将当前工作台的 `RuntimeOperationList`、`ArtifactReferenceList` 和按 agentId 过滤 Run 的历史替换为工作台结果画廊、受控图片预览/下载和来源隔离的历史批次视图；历史加载更多必须增量追加。
- [x] 4.4 复用或扩展现有 Artifact Content Gateway 与图片 Renderer，以 executionId + artifactId 获取图片 Blob；覆盖关闭预览、切换、失败和卸载时 Object URL 的释放。
- [x] 4.5 补充前端单元/组件测试，覆盖直接生成请求、生成中状态、成功/失败消息更新、历史分页追加、编辑上传、受控预览下载以及未调用 Runtime Replay 的断言。

## 5. 回归、真实验收与交接

- [x] 5.1 运行受影响 Python、Java 与前端定向回归；不执行 Maven 依赖下载、`mvn install` 或任何新的包安装，除非用户单独授权。
- [x] 5.2 在用户提供的现有服务配置下进行最小真实验收：工作台文生图、单参考图编辑、遮罩编辑、工作台历史分页、preview/download，以及 Agent Runtime 文生图与 History Replay 回归；如 provider 能力受限，记录实际矩阵而不伪造成功。
- [x] 5.3 审计工作台 API、history、Artifact metadata/preview/download 和前端持久状态，确认不存在 storageKey、storageRef、对象 key、上游 URL、Base64、原始模型响应、模型密钥或服务端 endpoint 泄露。
- [x] 5.4 更新图片生成阶段交接文档，分开记录已验证事实、本阶段未完成项与完成条件、超出范围问题及已修复中间故障；在用户审核和明确批准前不提交、推送、归档或删除旧记录。
