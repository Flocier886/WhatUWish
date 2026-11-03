## ADDED Requirements

### Requirement: Java 授权后跨服务交付文件
系统 SHALL 由 Java 按当前 Run 和 Session 解析文件身份与权限，再向 Python 提供受限的私有存储描述或经过大小验证的字节流。公共工具 schema SHALL 不接受后端 locator 或任意路径。桥接 SHALL 适用于本机 Local 与分离部署的 S3 场景。

#### Scenario: Local 服务不共享工作目录
- **WHEN** Java 与 Python 对同一个相对路径使用不同的文件系统根目录
- **THEN** Python 仍能收到 Java 已授权的实际文件字节并完成解析，不依赖 Java 工作区绝对路径

#### Scenario: S3 存储的输入
- **WHEN** Java 校验本轮 S3 文件并调用 Python
- **THEN** Java 先完成会话与 Artifact 授权，按预算从 S3 读取原字节并经认证的服务间 multipart 交给 Python；Python 不接收对象键或对象存储凭据，公共结果不含对象键

### Requirement: 隔离临时文件和资源预算
Python SHALL 为每次调用隔离解析输入与中间输出，限制文件大小、解析扩张、结果大小、运行时间，并在成功、失败或中断时清理未持久化临时文件。

#### Scenario: 解析失败后清理
- **WHEN** PDF/Word/Excel 解析中途失败或调用超时
- **THEN** 临时文件被清理且错误可定位，不留下可跨 Run 访问的内容

### Requirement: 解析结果与产物按现有权威合同收口
Java SHALL 保留工具执行事实、LLM observation 和 Artifact Ledger 的不同职责。只有已经持久化、具有本轮工具来源及合法元数据的文件才能作为 output Artifact 登记，Live/Replay SHALL 共享现有受控文件投影。

#### Scenario: 文档工具生成文件
- **WHEN** PDF 拆分、转换、CSV 写入或表格 spill 产生文件并保存成功
- **THEN** Artifact Ledger 记录本轮工具与文件身份，Agent 获取 Artifact ID，Live 与 Replay 能通过同一受控入口查看产物

#### Scenario: 普通解析结果
- **WHEN** 工具只返回文本、页面结构或表格统计而没有生成文件
- **THEN** 结果成为工具事实和有界 observation，不产生虚构 Artifact

### Requirement: 与首包和 RAG 的职责兼容
本能力 SHALL 复用第一包 Run 输入和既有 Artifact 文件服务，并保持旧纯文本任务可运行。一次性材料解析 SHALL 不自动创建知识库索引、修改原上传文件或改变会话文件权限。

#### Scenario: 旧纯文本任务
- **WHEN** 用户不带附件启动原有任务
- **THEN** Agent 原有工具与运行路径保持可用，不要求材料桥或 OCR 配置
