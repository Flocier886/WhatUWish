## Context

第一包已将选中的会话文件物化到 Java 管理的独立 Run 工作区，并登记内部 input Artifact。模型看到 inputs/ 下的相对路径；workspace_read 目前只读 UTF-8 文本。Python 服务不拥有该目录，不能据模型参数自行查业务库。本项目的 PythonToolClient 只发 JSON，默认请求超时 15 秒；既有 artifact_read、Report、生图链路已有 Java 校验后向 Python 传私有存储描述的先例。

新版 master 的 Java AbstractDocReadTool 与具体工具注册、Python docread/service.py、dataprep/service.py 及处理核心是主要搬运对象。其会话路径搜索、绝对路径回退、URL/MinIO URI 输入、Python FileInfo 上传和大结果 spill 上传等行为，与本项目的 Run 工作区及 Artifact Ledger 不同，不能直接开放。PDF reader 对扫描页只给 OCR 提示，不自动识别；Excel reader 支持 .xlsx/.xlsm，不支持 .xls。当前 Python requirements 尚未包含全部解析依赖。

## Goals / Non-Goals

**Goals:**

- 尽量搬运 master 的十个 docread 入口、六个 dataprep 工具及参数、处理内核、共用记录协议、错误和测试；保留准确的 Agent 工具描述。
- 从本轮相对路径或已授权 Artifact ID 取得原字节；Python 解析后，Agent 获得带来源、预算和继续使用指引的结果。
- 大结果与生成文件可供后续工具继续引用，并通过现有 Ledger、Artifact、Live/Replay、Reader 合同交付。
- 保留既有 RAG 的知识库检索职责；本变更按需解析本轮材料，不自动索引。

**Non-Goals:**

- 不引入代码沙箱、数据分析子 Agent、业务数据库 NL2SQL、文档生成平台或新主流程。
- 不公开任意绝对路径、外部 URL、file/minio URI、跨 Run 共享可写工作区。
- 不保证 OCR 无配置时可用，也不把扫描件缺字检测写成自动 OCR。

## Decisions

### 1. 搬运工具内核，薄适配现有运行时

优先搬运 master 的 docread 解析器、参数归一化、PDF 结构/引文逻辑与有价值的测试，以及 dataprep 六个工具和 _data 中的 schema、records、streams、tool_helpers、spill 逻辑。Java 工具名、描述、参数以 master 的 docread/dataprep 类为基线，映射到本项目 BaseTool 与工具配置。未发现 docread/dataprep 专属 Prompt YAML；实施时核对 Agent 通用提示与工具描述，只有真实存在且适用的 Prompt 才按完整原文搬运。

比较：从零重写每个工具会扩大功能偏差；整套搬入 master 的 FileInfo/URL/路径权限会突破本项目边界。每个工具记录源文件、参数、默认值、依赖、测试和适配差异，不能只搬运名称。

### 2. 统一可信的 Run 文件解析入口

公共参数只允许本轮工作区相对路径、授权 Artifact ID 和工具业务参数；拒绝模型传入 storageType、storageKey、storageRef、绝对路径、file/minio URI 与任意 URL。Java 按 AgentContext 的 runId/sessionId 校验：inputs/ 必须对应已物化文件及本轮 input Artifact；outputs/ 临时文件经 RunWorkspaceService.readable 校验；稳定 Artifact ID 经相应权限解析器验证。对 data_merge、sql_query 等嵌套文件引用同样逐项校验。Python 不查业务库。

跨服务文件桥统一由 Java 授权并读取原字节，再按受限 multipart 发送给 Python；Local 和 S3 输入采用同一合同。Python 只在隔离临时文件上调用 master parser，不需要对象存储读取凭据，也不接收模型或 Java 透传的存储定位。Java 工作区 root 不直接交给 Python。桥接层配置大小、超时、取消和临时文件清理，不沿用普通 PythonToolClient 的 15 秒超时。此实现比原计划的 S3 私有 locator 分支少一套协议，代价是 Java/Python 之间传输一次字节；单文件 32 MiB、单调用 64 MiB 的预算明确约束该代价。

比较：直接共享 Java 路径在跨主机时失效；Python 直接查 MySQL 扩大授权面；大文件全部编码进 JSON 会增加内存与请求体。桥接方式保持模型参数不变。

### 3. 大表与生成文件可以继续使用

沿用 master 的 inline data、artifact、source_path 三选一思想，但公共 source_path 仅是当前 Run 相对路径，artifact 仅接收受控 Artifact ID；URI 对象只在内部使用。Python 复用 schema 推断、行数/字节阈值、预览和 spill。小结果内联，大结果持久保存为 JSONL 等 Artifact，向 Java 返回完整私有描述。Java 经现有 ArtifactRuntimeCollector 与 Ledger 登记；模型与前端只看 Artifact ID、行列规模、样例及下一步提示。输出文件同样绑定本轮 toolCallId；失败或未登记时不能宣称交付成功。

工具直接产生的 spill 是可继续使用的 output Artifact，不要求 Agent 再手动调用 workspace_register；普通结构化结果只进工具事实与 observation。Run 清理后，未登记临时文件消失，已登记产物仍按现有权限规则可用。

### 4. Observation 与展示

LLM observation 保留来源、页码/工作表/行列、样例、统计、截断或 OCR 警告、继续读取参数及 Artifact ID；大表完整内容不直接塞入上下文。内部路径、存储键、私有 URL 与堆栈不能进入 LLM、SSE、Replay 或前端。前端继续消费既有 Tool Runtime 事实和 Artifact Reader/下载；只有具有稳定产品价值时才新增版本化 presentation，不按工具名解读任意动态 JSON。

### 5. 格式、资源、部署与验证

保留 master 对 PDF、Word、Excel、CSV/TSV、HTML、Markdown、文本和常见图片的真实能力：旧 .xls 提示转换；旧 .doc 需要 pyantiword/LibreOffice 才能按 master 降级；扫描 PDF 需后续 convert_to_images 与 image_ocr，OCR 后端未配置须明确失败。按页数、文件大小、解压量、行数、执行时间和输出字符分别设预算；首包 32 MiB 上传上限不是解析扩张上限。

先复用 master 单元测试，再验证 Java 鉴权、Local/S3 交接、嵌套引用、spill 连续使用、登记与失效；最后选择 PDF/Word/XLSX/CSV/图片做 Agent、Python、Ledger、Live/Replay、Reader 的代表性真实闭环。真实验收与任务勾选分开。

## Risks / Trade-offs

- [Java/Python Local 目录不共享] → 输入走 Java 字节流；输出按既有 Storage Port，正式跨主机部署核验 S3 或增加受控回传。
- [大文件或解压炸弹] → 对输入、展开、临时文件、结果和执行时间分别限额，超过时返回明确失败或可续读引用。
- [master 宽松路径和 URI 分支] → 公共参数前置拒绝，Python 只处理已授权暂存文件；覆盖符号链接、跨 Run、嵌套引用用例。
- [OCR 或旧 .doc 依赖不可用] → 可选配置明确暴露状态，基础解析链不假成功。
- [截断使 Agent 失去信息] → 返回规模、定位、截断标志和稳定引用，允许后续细读。

## Migration Plan

不改首包两张表的现有语义。分步引入 Python 依赖和可选 OCR 配置、受控文件桥、工具组、Artifact 输出投影；通过配置灰度启用。禁用新工具组可回滚新调用，既有 Artifact 继续由原文件服务读取。如需新增表或改变 Artifact schema，先给出含中文表/字段注释的迁移脚本并单独评审。

## Open Questions

- 搬运审计需核对 master Java schema 与 Python 可执行参数是否不一致，以实际可执行合同为准并记录兼容 alias。
- Local Artifact Storage 的跨服务配置及输出事务语义需在实施前核验；若跨主机不共享，明确 S3 前提或受控输出字节回传，不能静默指向另一台机器的本地路径。
- OCR 后端的配置与凭据以部署实际情况核对，不预设云服务可用。
