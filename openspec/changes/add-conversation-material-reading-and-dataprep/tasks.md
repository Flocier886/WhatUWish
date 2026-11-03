## 1. 固定搬运基线与接入合同

- [x] 1.1 逐项审计新版 master 十个 docread、六个 dataprep 工具的 Java/Python 源码、参数、默认值、操作、依赖、测试与结果；形成可直接搬运/必须适配/不在本包的来源清单，不以 README 宣传代替源码事实。
- [x] 1.2 核对 master 相关 Agent 通用 Prompt、文件提示和工具描述；完整搬运实际存在且适用的提示原文，说明不存在独立 docread/dataprep Prompt YAML 的事实及必要措辞适配。
- [x] 1.3 审核本项目首包 Run 输入 Artifact、RunWorkspaceService、ArtifactReadAccessResolver、PythonToolClient、ArtifactRuntimeCollector 与前端现有投影，固定跨服务输入、输出、授权和超时合同。
- [x] 1.4 确定 Local 与 S3 的运行配置、单次输入与解压预算、输出 spill 阈值、OCR 可选配置和真实依赖清单；记录对主功能效果有影响的 master 差异。

## 2. Run 授权与跨服务文件桥

- [x] 2.1 实现 Java 侧材料访问解析：本轮 inputs 相对路径、受控 outputs 临时文件与有权限 Artifact ID 分别校验身份、大小、类型、软删除与 Run/Session 归属。
- [x] 2.2 对所有参数形态实现统一递归或显式字段校验，覆盖 merge 左右输入、数据集列表、SQL 命名表；拒绝模型提交绝对路径、URL、URI、storage locator 和跨 Run 文件。
- [x] 2.3 实现带预算与可配置超时的服务间文件交付：Local/S3 均由 Java 授权后通过受控 multipart 发送原字节；Python 只在隔离临时目录获取经过校验的字节，失败/中断时清理。
- [x] 2.4 建立桥接工具的请求与结果映射测试，覆盖本机目录不共享、错误输入、符号链接、S3 对象键不出现在公共结果及超时取消。

## 3. 搬运文档理解工具组

- [x] 3.1 搬运 master 的 docread 兼容基类、service 及路径/参数归一化核心，并以本项目文件桥替换 master 的宽松绝对路径和 FileInfo/URL 上传行为。
- [x] 3.2 搬运 pdf_reader 的阅读、搜索、表格/图片/链接、页信息、目录、拆分/合并/转图等实际操作，以及 pdf_structure、citation_extractor；保留页码、截断、扫描页提示和可登记的输出文件。
- [x] 3.3 搬运 word_reader、excel_reader、csv_processor 的真实解析和处理能力；保留旧 .doc 条件降级、.xls 不支持、损坏或伪装 XLSX 的明确错误。
- [x] 3.4 搬运 html_processor、markdown_processor、text_processor 的读取、检索、写入/转换等实际操作，并将写入限制在当前 Run 的受控输出区域。
- [x] 3.5 搬运 image_ocr 与配置/依赖检查；未配置 OCR 时返回明确不可用，不影响其它解析器；对扫描 PDF 保留需后续转图再 OCR 的真实语义。
- [x] 3.6 将十个 docread 工具接入本项目 Java 工具集合与 Python 工具入口，保留 master 参数描述和默认行为；按本项目 Runner 输出有来源、有内容和继续读取指引的 observation。
- [x] 3.7 从 master 测试迁入有代表性的文档/表格样例回归，并补充损坏文件、超限、页面定位、OCR 缺失与跨服务文件桥的定向测试。

## 4. 搬运数据处理与产物连续使用

- [x] 4.1 搬运 master dataprep/_data 的记录输入、schema、流式/分块处理、tool_helpers、spill 与预览协议；将公开 URI/file 路径引用改为本项目相对路径或授权 Artifact ID。
- [x] 4.2 搬运 data_clean、data_merge、data_transform 的操作和参数合同，确保上游 inline/Artifact/文件结果及嵌套数据集均可连续加工。
- [x] 4.3 搬运 data_aggregate、data_validate、sql_query 的操作和参数合同；SQL 仅访问输入数据并拒绝写入/多语句，不触达业务数据库。
- [x] 4.4 将六个 dataprep 工具接入 Java/Python 工具注册，建立行数、schema、操作统计、样例、截断和可续用 Artifact ID 的 LLM observation。
- [x] 4.5 将 docread 生成文件及 dataprep 大表 spill 持久化到现有 Artifact Store，经可信 toolCallId 登记为 Ledger output；处理 Local/S3、重复调用、登记失败与清理，不把临时路径当交付文件。
- [x] 4.6 审核现有 AutoAgentExecuteResultEntity、ResponseBodyEmitter、Ledger Read/Replay 和 Artifact 文件卡片调用链；复用已有 Live/Replay/Reader 投影，仅在合同不足时新增安全且版本化的展示投影。
- [x] 4.7 迁入 master dataprep 关键测试并补充多步处理、嵌套越权、spill 后再次读取、SQL 禁止语句与持久化失败测试。

## 5. 真实闭环、部署说明与交接

- [x] 5.1 运行 Java、Python 和前端相关静态/定向回归，核对工具 schema、描述、响应预算、未配置依赖降级和 git diff --check；记录实际通过项而不虚报全量通过。
- [x] 5.2 用真实 Local 与 S3 文件各跑代表性输入，验证 PDF/Word/XLSX/CSV/图片从上传、选用、Agent 解析、数据处理到 Artifact 交付；确认 Java/Python 不共用目录也可执行。验收采用代表性组合，图片 OCR 在未配置后端时核对明确降级，不宣称识别成功；具体覆盖范围见第二包交接。
- [x] 5.3 验证无效文件、越权与软删除、扫描件/OCR 缺参、超时/中断、生成失败、spill 失败、Live/Replay/Reader 的代表性闭环；代表性真实服务、受控故障注入和 Java 中断定向回归的证据及未覆盖边界见第二包交接。
- [x] 5.4 写第二包独立交接：已验证事实、本包未完成及完成条件、阶段外问题、已修复故障分开记录；列明 master 搬运/适配差异、部署依赖和用户审核状态，不自动提交、推送或归档。
