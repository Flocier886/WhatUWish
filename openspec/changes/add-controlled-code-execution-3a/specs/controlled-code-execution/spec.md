## ADDED Requirements

### Requirement: 单次受控执行
系统 SHALL 仅在当前 Run 的会话工作区就绪且工具已启用时提供 `code_execution`，以独立执行环境运行一次 Python 源码，并保留模型可判断的结果。

#### Scenario: 使用真实会话材料计算
- **WHEN** Agent 对本会话已授权的 CSV 或 Excel 相对路径提交 Python 源码
- **THEN** 系统执行源码并返回有界 stdout、stderr、结果、耗时和成功状态，不向模型暴露宿主绝对路径或存储定位

#### Scenario: 语法或运行时错误
- **WHEN** 源码无法解析或执行时抛错
- **THEN** 系统返回可区分的错误状态及有界诊断，保留失败前已产生的有用 stdout/stderr

### Requirement: 会话文件和执行权限
系统 MUST 由服务端绑定会话工作区、执行预算和授权文件；模型不得指定宿主路径、隔离后端或重置会话工作区。上传文件的权威内容和本地 `inputs/` 物化副本 SHALL 不被远端执行反写；E2B 内的工作副本可以在执行时修改，但每次调用前必须从本地授权副本刷新。只有 `outputs/` 的有效变更 SHALL 回传并作为产物登记。

#### Scenario: 编辑远端工作副本
- **WHEN** 源码在 E2B 内修改已授权 `inputs/` 副本或写入临时工作文件
- **THEN** 修改仅影响远端工作区，不覆盖上传原件或本地 `inputs/`；临时文件不会被误登记为输出 Artifact，下次执行读取授权输入原字节

#### Scenario: 未授权材料与本地输入覆盖
- **WHEN** 源码试图读取未授权的本地会话输入，或本地执行试图覆盖 `inputs/`
- **THEN** 未授权材料不会上传 E2B，本地执行拒绝覆盖，且不会产生对应输出 Artifact

#### Scenario: 超时或取消
- **WHEN** 源码超过服务端上限、执行被取消或 Python 工具 HTTP 请求断开
- **THEN** 执行停止或失效，返回明确终态，不让迟到结果追加可见产物

### Requirement: 生成文件自动交付
系统 SHALL 仅从本次执行新增或修改的 `outputs/` 普通文件中采集产物，核验数量、大小、路径和字节，并绑定当前可信 toolCallId 登记到 Artifact Ledger。

#### Scenario: 图表与数据文件交付
- **WHEN** 源码生成有效的图表或数据文件
- **THEN** 模型观察包含已登记 Artifact ID 和相对路径，用户可在 Live、终态与 Replay 找到相同文件并通过受控 Reader 或下载访问

#### Scenario: 部分执行失败
- **WHEN** 源码在生成合法文件后抛错
- **THEN** 系统将执行标为失败、保留错误观察，并只对成功登记的文件明确声明部分产物

#### Scenario: 持久化或登记失败
- **WHEN** 文件写入 Content Store 或 Artifact Ledger 失败
- **THEN** 系统撤回未确认的交付声明，不向模型或前端提供不可用的 Artifact ID

### Requirement: 部署隔离与可验证性
系统 MUST 区分本地开发执行与生产隔离执行；只有配置并验证生产沙箱时才可将 3A 宣称为生产可用。

#### Scenario: 生产后端缺失
- **WHEN** 环境要求生产隔离但沙箱凭据或后端不可用
- **THEN** 工具明确失败或保持不可发现，不得退回宿主本地进程执行
