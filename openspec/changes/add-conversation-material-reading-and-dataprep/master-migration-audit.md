# 第二包源码搬运对照：规划时初查

参考根目录：D:/JavaStudy/ai-agent-master-02/ai-agent-master。本文是提案阶段的真实源码定位和接入判断，逐字段参数、回归样例、依赖版本与部署合同仍由任务 1.1—1.4 复核；不得把本文当成已实现或已验收事实。

## 1. 产品说明与运行链

- README.md 的 Discover/Analyze 介绍了私有文档证据链、数据处理与工具生态；具体执行合同以源码为准。README 所述多模态 RAG 还包含索引、向量、检索，与本包按需文档读取并非同一功能。
- Java 注册入口：Reactor-agent-domain/src/main/java/org/wwz/ai/domain/agent/runtime/tool/factory/AgentToolCollectionFactory.java 的 registerDocReadTools、registerDataPrepTools。共同远端封装：tool/common/docread/AbstractDocReadTool.java。十个 docread + 六个 dataprep 工具各有 Java schema/描述类。
- Python 路由：reactor-tool/reactor_tool/api/tool.py；执行：tool/docread/service.py、tool/dataprep/service.py；入参和响应：model/protocal.py 的 DocgenRequest 与各路由的 data/fileInfo 包装。
- Prompt：reactor-tool/reactor_tool/prompt 下未发现 docread/dataprep 专属 YAML；工具描述位于 Java 与 Python 的类内；Java runtime/util/FileUtil.java 有上传文件用户消息提示。不能凭习惯凭空新增所谓“master 原版 docread Prompt”。
- 当前项目基线：RunWorkspaceService 将原字节放在每 Run 的 inputs/，ConversationRunInputRecorder 登记内部 input Artifact；DefaultToolCollectionFactory 暴露 workspace_*；PythonToolClient 只传 JSON 且默认 15 秒超时；ArtifactReadTool 与 ReportInputArtifactResolver 已有 Java 授权再传私有 locator 的模式。

## 2. docread 十个入口

| 工具 | master Python 核心 | 搬运要点 | 本项目适配 |
| --- | --- | --- | --- |
| pdf_reader | tool/docread/pdf_reader.py | 阅读与页范围、表格、图片、链接、搜索、目录、元信息、转图、拆分/合并/摘页；扫描页无字仅提示 OCR | 输入路径授权；生成文件入 Artifact；页数/字节预算 |
| pdf_structure | tool/docread/pdf_research_core.py、pdf_research.py | PDF 结构与章节推断 | 限时/限页；位置进入 observation |
| citation_extractor | 同上 | 引文提取 | 保留来源页码与引用结构 |
| word_reader | tool/docread/word_reader.py | .docx/.docm 标题、段落、表格；旧 .doc 依赖外部降级 | 外部依赖不可用时明确失败 |
| excel_reader | tool/docread/excel_reader.py | .xlsx/.xlsm 工作表选择、范围、行记录；拒绝 .xls 与伪装文件 | 大表返回/续用预算；保留 sheet/range |
| csv_processor | tool/docread/csv_processor.py | read/query/write/stats/convert | 写入只能落受控 outputs，完成后登记 |
| html_processor | tool/docread/html_processor.py | 文本、链接、表格、元信息及转换 | 不把原始 HTML 当安全前端预览 |
| markdown_processor | tool/docread/markdown_processor.py | 读取、章节处理、写入、合并/转换等 | 输出路径和多输入逐一授权 |
| text_processor | tool/docread/text_processor.py | 读取、搜索、替换、差异、变换、分合文件等 | 输入只读、写入 outputs；不覆盖原上传 |
| image_ocr | tool/docread/image_ocr.py | 受支持图片、OCR_TYPE 后端和可选语言/提示参数 | OCR 后端/凭据配置独立检查；无配置不假成功 |

共用文件：tool/docread/_compat.py、_recovery.py、paths.py、service.py。paths.py 当前会尝试多个会话根并接受已存在的绝对路径；这是必须替换的安全边界，不能直接公开给模型。tests/test_docread_smoke.py 及 PDF 相关测试可作为移植回归的起点。

## 3. dataprep 六个入口

| 工具 | master Python 核心 | 搬运要点 |
| --- | --- | --- |
| data_clean | tool/dataprep/data_clean.py | 去重、缺失值、空白、类型规范化；填充值参数是 fill_value |
| data_merge | tool/dataprep/data_merge.py | merge/concat、左右输入、键与连接类型；不能漏验右侧引用 |
| data_transform | tool/dataprep/data_transform.py | 列名、类型、映射、衍生列等顺序变换 |
| data_aggregate | tool/dataprep/data_aggregate.py | groupby/pivot/describe/value_counts/rolling |
| data_validate | tool/dataprep/data_validate.py | schema 规则、错误记录和校验报告 |
| sql_query | tool/dataprep/sql_query.py | 仅把输入表加载到内存 SQLite，执行受限 SELECT；不是业务数据库 SQL 工具 |

共用数据层：tool/dataprep/_data/artifacts.py、records.py、schema.py、streams.py、progress.py、tool_helpers.py，另有 _path_safe.py 和 service.py。records.py 支持 inline records、file/minio/memory URI，默认大结果按 50,000 行或 5 MiB spill，提供 schema、row_count 与预览；这些阈值及实际处理链应复用，公共 URI 形式必须收窄为本项目授权引用。tests/test_data_clean.py 可用于 fill_value 合同回归。

## 4. 必须做的边界适配

1. master 的 workspace_root/路径回退依赖服务可见的工作区，本项目 Java/Python 分离；在 Java 根据 Run 清单和 Artifact 授权解析，Python 接收内部 locator 或受控字节流，在隔离临时文件上调用搬运的解析器。
2. master 的 Python fileInfo/URL 上传不是本项目的产物权威；文件和大表结果通过现有 Content Store、ArtifactRuntimeCollector、Ledger 登记。模型只取得 Artifact ID 与可继续处理的摘要。
3. 本项目 Python requirements 目前缺 PyMuPDF、python-docx、openpyxl、pandas 等依赖；按工具真实 imports 补齐并控制配置、内存、超时。OCR 背后复用 master MRAG OCR 后端并不等于本项目已有同等服务，需单独核实部署。
4. 当前 HTML/Markdown/文本操作包含读取和写入；写入操作必须只作用于当前 Run 的 outputs/，不得让源文件或首包 inputs/ 被修改。
5. Local 输入可由 Java 受限流传输；分离部署的持久化输出以 S3 为标准路径。本机 Local 输出需核验既有内容根是否确实共享；若不共享，必须补受控输出字节回传，不得返回无法读取的“已交付”文件。

## 5. 2026-10-29 实施后源码比对与差异

- 对新版 master 的 reactor-tool/reactor_tool/tool/docread、tool/dataprep 与本项目 app/material 下同名 Python 源码逐行比对：25 个可比文件中，除 image_ocr.py 外的 24 个文件相似度约 96.6%—100%。_compat.py、_recovery.py、_data/artifacts.py、_data/schema.py、_data/streams.py、_data/progress.py、_path_safe.py 完全同文；其余主要是包导入路径、中文说明和少量安全修正。这证明核心解析/处理操作以 master 源码搬入，而非按 README 自行重写。静态源码比对不代表所有操作已真实验收。
- image_ocr.py 保留 master 的图片格式、大小、语言/提示参数和多模态消息语义，但将 master MRAG 的 get_ocr_model / VLLMClient 替换为本项目独立 OCR 配置与 HTTP 调用；未配置时明确失败。master paddleocr-vl 未接入，不能宣称 OCR 后端全量对齐。
- word_reader.py 对旧 .doc 在缺少 pyantiword 时继续尝试 master 已有的 LibreOffice 降级；data_transform.py 对 master 原有 derive 表达式加 AST 白名单，拒绝属性链逃逸；sql_query.py 在 master 的文本只读门禁外增加 SQLite authorizer。安全增强也可能限制 master 允许的复杂表达式，按本项目 Run 安全边界保留。
- Java 工具 schema 由同一搬入 Python 内核的 parameters/description 生成受控目录；16 个名称、参数与描述的生成结果和 Java material-tool-catalog.json 静态对比相等。公共 file_path、artifact、datasets、tables 等引用收窄为本轮路径或授权 Artifact ID。master FileUtil.formatAvailableFilesUserBlock 的 <user_uploaded_files> 围栏搬入本轮用户消息；其中 URL 文案替换为本项目 fileId、类型、大小和工作区相对路径。没有独立 docread/dataprep Prompt YAML 可搬。
- S3 与 Local 输入现在统一由 Java 按 Run/Session 授权后读取原字节，经认证 multipart 交给 Python；原提案中的 S3 私有 locator 分支未实现，规格已同步为真实合同。Python 不查询业务库或持有读取 S3 输入的凭据。S3 输出由 Python 写现有 Artifact Store；Local 输出字节回传 Java 写本机 Store，消除了共享目录假设。批次 Ledger 登记失败会撤回运行期声明并只尝试清理无账本引用对象；数据库提交、网络中断和存储服务的真实故障闭环仍待后续验收。
- 单文件 32 MiB、单调用输入 64 MiB、Excel 解压 128 MiB / 20 万单元格、PDF 200 页、单次 observation 16,000 字符、Local/S3 输出单文件 32 MiB / 总量 64 MiB；master dataprep 原有 50,000 行或 5 MiB spill 阈值保留。旧 .xls、扫描 PDF 自动 OCR、业务库 SQL、master 宽松绝对路径/URI、MRAG 索引不属于当前接入合同。
