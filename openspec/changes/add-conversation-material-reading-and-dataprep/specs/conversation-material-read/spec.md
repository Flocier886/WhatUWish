## ADDED Requirements

### Requirement: 按本轮授权文件读取内容
系统 SHALL 让 Agent 使用本轮受控相对路径或有权限的 Artifact ID 选择材料，并在解析前校验会话、Run、文件状态、内容大小和类型。Python SHALL 只处理 Java 授权传入的文件内容，不根据模型参数查询业务库或读取任意宿主路径。

#### Scenario: 读取本轮二进制输入
- **WHEN** 用户在当前 Run 选中 PDF、Word、Excel、CSV 或图片且文件校验成功
- **THEN** Agent 可以调用对应的解析工具获取实际内容或明确的能力限制，而无需接触 storage key 或绝对路径

#### Scenario: 拒绝越权文件定位
- **WHEN** 模型提供其他 Run 的路径、符号链接、绝对路径、存储键、外部 URL 或未授权 Artifact ID
- **THEN** 系统拒绝读取，不向 Python 下发可用文件描述，也不泄露内部定位信息

### Requirement: 文档读取工具组
系统 SHALL 按 master 实际合同提供 pdf_reader、pdf_structure、citation_extractor、word_reader、excel_reader、csv_processor、html_processor、markdown_processor、text_processor 和 image_ocr 的适用操作、参数、默认值及错误指引；不得只公开空壳工具名。

#### Scenario: 结构化读取 PDF、Word 与表格
- **WHEN** Agent 请求读取 PDF 页面、Word 标题/段落/表格或 Excel 工作表/单元格范围
- **THEN** 返回对应结构、来源定位和实际数据，并注明截断及可继续读取的位置

#### Scenario: 执行文本和表格文件处理
- **WHEN** Agent 对 CSV、HTML、Markdown、文本调用受支持的读取、查询、统计或转换操作
- **THEN** 系统按工具原有语义执行；如生成文件，仅在受控登记后提供稳定引用

#### Scenario: 不支持或损坏的文件
- **WHEN** 输入是损坏文件、旧版 .xls、错误格式伪装的 .xlsx 或工具不支持的类型
- **THEN** 工具返回可理解的失败原因和修正建议，不报告虚假成功

### Requirement: OCR 与扫描文档的真实能力边界
系统 SHALL 区分 PDF 文本提取、扫描页检测与 OCR。image_ocr SHALL 仅在已配置并可用的后端上对受支持图片执行识别，保留语言或提示参数可用时的实际效果。

#### Scenario: 扫描 PDF 没有可提取文字
- **WHEN** pdf_reader 遇到没有文字层的页面
- **THEN** observation 明确提示扫描内容可能需要页面转图及 OCR，不声称已自动识别正文

#### Scenario: OCR 后端不可用
- **WHEN** Agent 调用 image_ocr 但 OCR 依赖或凭据不可用
- **THEN** 工具给出明确失败与配置需求，其他不依赖 OCR 的读取工具仍可使用

### Requirement: 有界且可决策的阅读观察
系统 SHALL 对解析输出实施大小和时间预算，并在 Agent observation 中保留文件身份、页码/工作表/行列、有效内容、截断状态和后续读取方式；内部 locator 不属于 observation。

#### Scenario: 大文档需要续读
- **WHEN** 文档内容超出单次 observation 预算
- **THEN** 返回受限内容、原规模与继续读取的定位参数，原内容不被无提示丢弃
