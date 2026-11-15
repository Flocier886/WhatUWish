# 第二包材料理解与数据处理：代码审核交接

当前本机材料桥令牌已分别写入 Java/Python 私密配置，配置和重启前提见 `docs/local-runtime-readiness-audit-2026-11-13.md`。以下原始阶段记录中的环境变量缺失故障是当时的事实，不再代表本机当前配置。

## 2026-10-29 失败闭环验收补记（覆盖下方旧测试状态）

- 第二包任务现为 **26/26**；5.3 采用代表性真实服务闭环及受控故障注入完成。用户代码审核与最终验收仍待进行；本轮没有提交、推送、切分支或归档。
- 真实损坏 PDF Agent Run 953aa325-8a42-48f6-91d3-4d735de8cfbe：pdf_reader 失败，Live 和 Replay 均包含 material_tool_failed，未交付产物。真实扫描 PDF 一页无文字层时，pdf_reader 返回空正文与扫描/OCR 警告；未配置 OCR 时 image_ocr 明确失败。
- 隔离 Python 服务将 Artifact Local 存储根指向本次测试专用的普通文件，分别复现 data_clean(force_spill) 和 csv_processor.write 的真实持久化失败：工具结果为 success=false、material_tool_failed，artifacts 和 materialOutputs 均为空。连接该隔离服务的真实 Agent Run 779fb0fd-42be-4480-b81c-0acc2be294d4，Live/Replay 均可见失败，没有产物声明；未登记 ID 的 metadata、Reader 预览及下载均为 HTTP 404。
- 隔离 Java 服务配置 1 秒材料超时，专用慢响应端点延迟 5 秒；真实 Agent Run e8857bd2-aebe-4775-b304-b66df58101cb 的 csv_processor 在 Live/Replay 中均为 material_transport_error，无产物声明，未登记 ID 的 metadata/Reader/download 均为 HTTP 404。线程中断状态及 material_interrupted 错误码由 Java 定向回归覆盖，本轮没有把它冒充真实客户端断开验收。
- 隔离 Java 服务对接专用故障端点，返回缺失登记必需字段的产物描述；真实 Agent Run e074a278-941c-428a-baba-4bb53d6e43c7 的 Live/Replay 均显示 material_artifact_registration_failed，未向模型宣称故障 ID，Reader HTTP 404。批量登记前校验、无部分绑定、已登记对象不误删及未登记对象补偿由 Java 定向回归覆盖。这是受控协议故障注入，并非真实 MySQL 提交故障。
- 本轮重新运行 Python 材料桥 25/25、Java Resolver/产物与登记三个类合计 12/12，均通过。真实 OCR 凭据识别、真实数据库提交失败和真实客户端中断仍未覆盖，不作为本包完成事实；如需逐项验收，可另行安排专项测试。

## 2026-10-29 真实环境验收补记（历史状态）

- 本轮按用户新授权执行代表性真实测试。使用当前源码重新打包 Java 应用，在本机 Java `8091` / Python `18081`、真实 MySQL、MinIO/S3 与 Local 文件存储下验证；没有提交、推送、切换分支或归档。当前任务 **25/26**：`5.2` 已勾选；`5.3` 保留未勾选。用户代码审核仍待进行。
- 真实上传与原字节：PDF、DOCX、XLSX、CSV、PNG 各上传并下载，五种文件字节一致；Python 材料端点分别成功解析 PDF 正文、Word 段落、Excel 行、CSV 行；`data_clean` 清理内联行成功。图片 OCR 因未配置后端明确失败，不宣称成功识字。未带服务间密钥的材料请求为 HTTP 403。
- 真实 Agent Run `1f001673-c24a-4484-aec3-f60f3531e812`：模型顺序调用 `pdf_reader`、`csv_processor`、`data_clean`，三者 `success=true`；Live 有输入和工具事实，Replay HTTP 200 且包含对应工具及输入身份。Run `3e25dc79-cda0-4036-8b7d-5088d40c2882` 中 `word_reader`、`excel_reader` 均成功并进入 Replay。
- S3 输出 Run `217d7ed2-3c18-4e37-b589-7726e9ea4a55`：PDF 第 1 页生成 `extracted.pdf`，工具成功、Ledger 登记，Live/Replay 包含产物，受控 metadata/download HTTP 200、下载以 `%PDF` 开头。Local 模式通过 `SPRING_APPLICATION_JSON` 显式覆盖 dev 存储配置；Run `6868e254-2a63-488b-8bdd-538b043c3a94` 同样生成、登记并下载 PDF，物理对象 `tmp/material-local-artifacts/v1/artifacts/c4c0b4d543b54f06ae85fe79196a5c1b/content` 存在且为 788 字节，证明无需 Java/Python 共享工作目录。
- Local CSV Run `7efc5610-40f4-49d0-bb0f-96e9894e84f2`：`csv_processor.write` 生成 Artifact，Replay 可见，metadata 显示 `text/csv` 与 `text/v1`，Reader 预览 HTTP 200、download HTTP 200；CSV 实际表头由内核排序为 `amount,category`。真实 Python S3 spill `data_clean(force_spill)` 生成 1 个 JSONL 对象，模型 observation 隐藏 storageKey；原字节再传 `data_aggregate` 成功。只读 SQL 对内联表求和为 8。
- 代表性失败：错误文件令牌 HTTP 403、软移除后下载 HTTP 409、跨 Run Artifact metadata 404、PDF 不支持预览 409、未认证 Python 桥 403；损坏 PDF、写入 SQL、`file://` 路径绕过均返回失败。未做真实存储故障、数据库提交失败、超时/中断或 OCR 有凭据识别等注入场景，不把静态/模拟测试写成真实成功；`5.3` 等待这些闭环或用户明确缩窄验收范围。
- 首次真实 Agent Run `59eb2760-e941-4ebc-af02-a2cc5c4c737c` 暴露 `MaterialFileAccessResolver` 对泛型 `getAttribute` 直接调用 `String.valueOf`，Java 错选 `char[]` 重载导致 `ClassCastException`；已改为先取 `Object` 再转换，并补 1 个本轮 input 授权回归。修复后重跑上述 Agent Run 成功。相关 Java 定向测试现在 10/10 通过（Resolver 4 项、输出/补偿 6 项）。
- 本轮临时验收脚本及日志位于已存在的 `tmp/`，服务间密钥仅保存在 `tmp/material-bridge-token.txt`；不要加入提交。真实验收创建了专用会话、Run 和 Artifact，未删除这些持久证据。

记录日期：2026-10-29。分支：261024-flocier-user-material-workflow。OpenSpec 变更：add-conversation-material-reading-and-dataprep。以下是代码审核前的旧记录；最新验收状态与 26/26 进度以上方失败闭环补记为准。本轮不提交、推送、切换分支或归档。

## 一、已经验证的完成事实

- 十个文档读取入口：pdf_reader、pdf_structure、citation_extractor、word_reader、excel_reader、csv_processor、html_processor、markdown_processor、text_processor、image_ocr；六个数据处理入口：data_clean、data_merge、data_transform、data_aggregate、data_validate、sql_query。Python 核心按新版 master 的同名 docread/dataprep 与 _data 源码搬入，Java 通过同源生成的受控 schema/description 注册。源码逐文件对照与必要适配详见 master-migration-audit.md 第 5 节。
- Java MaterialFileAccessResolver 根据本轮 Run 和 Session 授权 inputs、受控 outputs、同会话可见且未软删除的 output Artifact；嵌套 datasets 和 SQL tables 同样逐项解析。模型不能直接提交绝对路径、URL、对象键、任意 URI 或服务内令牌。Java 授权后用带独立密钥的 multipart 向 Python 传原字节，Python 在独立临时目录执行解析；输入不依赖 Java/Python 共享目录。
- 数据工具保留 master 的 inline、schema、预览、行数/字节 spill 和多步处理。结果文件走已有 Artifact Store 与可信 toolCallId 的 Ledger 登记；Local 输出受控回传 Java 落盘，S3 输出由 Python 存储，模型获得可继续使用的 Artifact ID，不获得 storageKey。产物批量登记失败会撤回运行期声明并尝试回收无账本引用的本次新对象。生成文件仅在后端验证类型、大小与内容后声明预览；Windows CSV MIME 已统一为 text/csv。
- 本轮静态及定向证据：Python 材料桥 25 项通过；另一次材料桥加模拟 S3 27 项通过（补充新用例前）；Java 新增超时/中断定向类 6 项通过，其他 Java 定向类此前 2+3+5 项通过；前端既有 Artifact 文件列表 9 项通过；16 个 Python schema 与 Java 资源目录静态一致；OpenSpec strict validate、Python compileall 与 git diff --check 通过。上述均不访问已启动的真实服务。没有宣称全量测试通过。

## 二、本包未完成及完成条件（旧状态，已由顶部补记更新）

- 任务 5.2：待用户审核本轮代码后，在真实 Local 和 S3/MinIO 模式分别跑上传、选择、Run、PDF/Word/XLSX/CSV/图片解析、数据处理、Artifact 下载或 Reader；核对 Java/Python 分离目录与 Live/Replay。现在不能勾选。
- 任务 5.3：待同一验收阶段验证越权、软删除、损坏文件、OCR 缺参、超时/中断、spill 与生成失败、登记回滚以及 Live/Replay/Reader 的失败末态；只有拿到可复核证据才勾选。
- 用户尚未审核代码，也尚未确认部署、提交、推送或归档。24/26 不是第二包最终验收。真实 OCR 后端凭据及旧 .doc 外部转换器是否可用，须以实际部署核实。

## 三、阶段外问题

- 第三包 code_interpreter/沙箱与自由分析、第四包更丰富的文档生成和交付，以及 MRAG 索引、多用户治理，不在本次代码范围。旧 .xls 不支持；扫描 PDF 需要先转图，再在可用 OCR 后端下调用 image_ocr。
- 前端仍使用现有通用 Tool Runtime、Artifact 卡片、Reader 与 Replay 投影；本包没有另建专属文档/数据结果 Renderer。以后如果要增加专属展示，先定义后端版本化 presentation 合同，不由前端猜动态工具 JSON。
- 默认未配置 AI_AGENT_MATERIAL_BRIDGE_TOKEN 时材料调用明确失败；这是部署前提，不影响旧纯文本任务走原有链路。Java/Python 需配置同一密钥；S3 输出需两端指向同一正式对象存储配置；Local 输出无需共享目录。OCR_TYPE 及 VLM/DeepSeek 后端凭据单独配置，缺少时不冒充识别成功。

## 四、已修复的中间故障

- 嵌套 data_merge.datasets 与 sql_query.tables 的授权文件令牌此前未能一致映射；已改为逐项解析并覆盖定向用例。
- data_validate 的大量 valid_data 与普通大内联结果以前可能仅被 observation 截断；现在转受控 spill，并按实际路径匹配持久对象，避免同名文件串号。
- 解析成功但产物未登记时曾可能向 Agent 宣称可用 ID；现在登记失败改为失败 observation、清理未引用对象并撤回运行期声明。Local 写入先临时文件后移动；Python 写入失败清理临时文件。生成文件预览元数据生成失败时，新存储对象也纳入补偿清单。
- Windows 将 CSV MIME 识别为旧 Excel 类型，导致 Reader 预览降级；现统一为 text/csv，并有 Python 定向测试。旧 .doc 缺 pyantiword 时仍尝试 LibreOffice。

## 五、master 搬运与本项目适配

- 参考根为 D:/JavaStudy/ai-agent-master-02/ai-agent-master；同名 25 个 Python 文件逐行比对，24 个非 OCR 文件与 master 约 96.6%—100% 相似。OCR 保留参数与多模态语义，因本项目没有 master MRAG OCR 客户端，改为独立配置接入；paddleocr-vl 未搬入。
- master 的宽松工作区路径、FileInfo/URL 与公开 file/minio URI 不进入模型工具合同。本项目用 Run 授权、受控 Artifact ID 和 Java/Python 服务间原字节桥。S3 输入也由 Java 读取后传字节，规格已从原先的私有 locator 方案更新；因此增加一次受预算约束的跨服务传输，但不要求 Python 具有输入 S3 凭据。
- 已搬入 master 的 <user_uploaded_files> 用户消息围栏语义，但文件条目改成本项目的 fileId、原文件名、类型、大小和 Run 相对路径。不存在可直接搬入的独立 docread/dataprep Prompt YAML。所有模型可见工具描述来自搬入内核生成的目录，并对文件引用规则做必要收窄。

## 六、审核入口

优先看 master-migration-audit.md 第 5 节、app/material/docread、app/material/dataprep、app/material/service.py、MaterialFileAccessResolver.java、MaterialTool.java、PythonToolClient.java、DefaultToolRunner.java、ArtifactRuntimeRegistrationService.java 与 tasks.md。工作区还有 .agents、.codex、临时 Maven 设置、logs/tmp 等既存未跟踪物，后续提交只能精确选择本包文件，不可笼统 git add .。
