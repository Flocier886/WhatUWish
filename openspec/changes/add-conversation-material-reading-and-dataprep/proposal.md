## Why

第一包已让用户文件在 Run 前上传、按 Run 授权并物化到 Agent 工作区，但 Agent 目前只能用 workspace_read 理解 UTF-8 文本；PDF、Word、Excel、图片等文件虽可保存和定位，内容尚不能可靠进入分析链。现在需要沿新版 master 的 docread 与 dataprep 工具及服务补齐“读取材料 → 提取结构 → 清洗和分析表格 → 继续使用结果”的能力，同时适配本项目现有的 Run 隔离与 Artifact 安全合同。

## What Changes

- 接入新版 master 的文档工具组：PDF 阅读/结构/引文、Word、Excel、CSV、HTML、Markdown、文本及图片 OCR。尽量复用其 Python 处理核心、Java 工具参数与描述、错误语义和适用的测试；按原有能力边界处理不支持的格式、缺失 OCR 配置和扫描件。
- 接入新版 master 的数据处理工具组：clean、merge、transform、aggregate、validate、sql_query，连同其共享的记录输入、schema、预览、大结果 spill 和连续加工合同，避免每个工具重新发明数据交换方式。
- 增加 Run 受控的跨服务文件读取适配：模型只提交本轮相对路径或受控 Artifact ID；Java 校验当前 Run、文件归属及大小，再向 Python 传递私有存储描述。Python 不查询业务库，也不直接读取 Java 的宿主路径或接受模型给出的 storage key、任意 URI。
- 将解析结果与数据处理结果投影为有界而可续用的 Agent observation；产生文件时复用现有 Artifact Ledger、受控内容访问及 Live/Replay 交付合同，避免把临时路径当稳定产物。
- 明确一次性材料读取与现有 RAG 知识库的职责边界；保留第一包上传与工作区能力，不引入第三包代码沙箱、通用子 Agent 平台或第四包文档生成系统。

## Capabilities

### New Capabilities

- conversation-material-read：以受控 Run 文件身份读取文档、表格和图片内容，返回结构化摘要、可定位片段及失败指引。
- conversation-data-preparation：对已授权表格与上游结果执行清洗、合并、转换、聚合、校验和只读 SQL，支持有界内联及持久中间产物。
- run-material-tool-bridge：Java/Python 之间的授权文件交接、结果观察和 Artifact 登记边界，使工具可跨进程、跨部署使用。

### Modified Capabilities

无；当前 openspec/specs 目录没有需修改的既有主规格。与首包文件输入、Artifact 和 Runtime 的兼容要求写入上述新能力规格。

## Impact

- Java：工具发现与参数合同、Run 文件/Artifact 授权解析、Python 请求封装、工具 observation 与 Artifact 结果收口。
- Python：docread/dataprep 解析内核与共用数据协议、临时文件隔离、Local/S3 内容读写适配、工具端点及错误映射。
- 依赖与配置：PyMuPDF、python-docx、openpyxl、pandas 等按搬运工具实际需要引入；OCR 后端单独配置并显式降级；超时、大小和截断预算需明确。
- 产品展示：沿用现有工具事实、Artifact 文件卡片和受控 Reader/下载；如需专属过程展示，另按版本化 presentation 合同设计。
- 参考源码：D:/JavaStudy/ai-agent-master-02/ai-agent-master 的 Reactor-agent-domain 工具集合、reactor-tool/tool/docread、tool/dataprep、API、测试及对应 Prompt/工具描述；实施前以逐项搬运审计确认可复用部分。
