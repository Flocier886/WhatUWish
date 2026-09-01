## ADDED Requirements

### Requirement: 工作台直接执行图片生成能力
系统 MUST 提供独立图片工作台生成接口，接收 prompt、模式、尺寸、输出数量、参考图和遮罩图的受控上传。该接口
MUST 通过工作台适配器和共享图片执行内核调用 Python 图片核心；不得调用
`image_generation_tool.executeRich(...)`、创建 AgentContext、创建 Runtime Run 或订阅 Runtime Event。

#### Scenario: 工作台文生图
- **WHEN** 用户未上传参考图而提交图片工作台请求
- **THEN** 系统 MUST 创建 `WORKBENCH` execution、调用共享图片核心生成图片，并在成功后返回受控结果 Artifact 列表和 executionId

#### Scenario: 工作台图生图和遮罩编辑
- **WHEN** 用户上传参考图，并可选地提交与其对应的遮罩图和编辑指令
- **THEN** 系统 MUST 校验并登记输入 Artifact、保留输入顺序，并通过共享图片核心执行 edits 模式

### Requirement: 图片执行核心在两种入口间复用
系统 MUST 让 Agent 图片 Tool 与图片工作台复用同一个 Java 图片执行内核、Java/Python stream client、
版本化协议校验、请求规范化、超时/错误处理与 Python 图片核心。工作台适配器与 Runtime Tool 适配器 MUST 各自
负责入口专属的 Artifact 登记、状态投影和结果 DTO，不得互相调用。

#### Scenario: Runtime Tool 继续可用
- **WHEN** Agent 通过 `image_generation_tool` 发起文生图或引用当前可访问 Artifact 编辑图片
- **THEN** 系统 MUST 保持既有 Tool Invocation、Runtime Fact、Live、History Replay 和 LLM observation 语义，并使用同一共享图片执行内核

#### Scenario: 工作台路径不产生 Runtime 事实
- **WHEN** 用户从图片工作台完成或失败一次生成
- **THEN** 系统 MUST 不新增该工作台请求对应的 Tool Invocation、Runtime Event、Runtime Replay 或 Agent Run 记录

### Requirement: 工作台使用本地创作状态而非 Runtime Timeline
工作台前端 MUST 在提交后创建本地用户请求项和生成中结果项，并在直接接口返回后以成功图片卡或受控失败状态更新。
工作台主界面 MUST 不将 `RuntimeOperationList`、`ArtifactReferenceList`、Runtime SSE 或 `loadReplay` 作为过程和结果的主数据源。

#### Scenario: 图片生成进行中
- **WHEN** 工作台生成接口尚未返回
- **THEN** 前端 MUST 展示本次请求的生成中状态，并允许用户继续查看此前已经完成的图片结果和历史批次

#### Scenario: 图片生成接口失败
- **WHEN** 工作台直接生成接口返回受控失败或网络错误
- **THEN** 前端 MUST 仅将对应生成中项更新为失败状态并展示受控错误，不得把该失败伪装为 Runtime Replay 或清除已完成的历史图片

### Requirement: 工作台结果画廊复用受控 Artifact 内容能力
工作台 MUST 将生成图片呈现为图片画廊或结果卡，并使用 executionId + artifactId 调用受控 Artifact preview/download。
前端 MUST 继续正确释放临时 Blob/Object URL，且不得持久化图片正文、模型响应、对象存储 URL 或上游 URL。

#### Scenario: 打开和关闭工作台结果预览
- **WHEN** 用户打开一张工作台生成图片并随后关闭预览、切换图片或卸载页面
- **THEN** 前端 MUST 只通过受控内容 API 获取图片数据，并在不再使用时释放对应 Object URL

### Requirement: 工作台独立分页历史恢复
系统 MUST 提供工作台 history API，按 sessionId 和分页参数返回 `WORKBENCH` execution 的受控执行信息、输入计数、
输出 Artifact 身份、状态和时间。前端刷新或重新进入工作台后 MUST 通过该 API 恢复历史批次，不得读取 Runtime
Replay、localStorage 或模型服务历史。

#### Scenario: 刷新后恢复工作台历史
- **WHEN** 用户完成图片生成后刷新浏览器并再次进入同一工作台会话
- **THEN** 前端 MUST 请求工作台 history API，并以历史批次形式恢复此前已经持久化的图片结果与当前文件能力

#### Scenario: 加载更多工作台历史
- **WHEN** 用户在首个历史页后请求更多图片生成记录
- **THEN** 前端 MUST 仅请求下一页工作台 history，并将新批次追加到已有历史而不重复、乱序或重新拉取 Agent Runtime 图片记录
