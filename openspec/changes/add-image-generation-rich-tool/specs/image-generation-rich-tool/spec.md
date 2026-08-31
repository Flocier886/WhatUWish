## ADDED Requirements

### Requirement: 完整迁入图片生成核心主链
系统 SHALL 以隔壁 master `image_generation.py` 的图片生成核心为基线整体迁入文生图、图生图、遮罩编辑、Responses/native edits/legacy/chat 兼容降级、图片结果提取、二进制物化、MIME 与扩展名推断、去重、文件命名和大图片原始响应脱敏行为。实现 SHALL 只在服务端配置、Artifact 输入读取、Artifact 输出持久化与本项目私有协议边缘适配，不得以新写的缩减请求流程替换已存在的核心分支。

#### Scenario: 文生图保留多接口降级
- **WHEN** Agent 或工作台以无参考图请求文生图，且上游 Responses 接口返回未实现状态或请求异常
- **THEN** 系统 MUST 按 master 定义的 fallback 顺序尝试兼容接口，并在生成成功后登记正式图片 Artifact 和受控回退标记

#### Scenario: 单图遮罩编辑保留原生 edits 路径
- **WHEN** 请求包含一张参考图和可选遮罩图
- **THEN** 系统 MUST 使用 master 的 native `/images/edits` multipart 构建行为，并将遮罩作为对应编辑输入而不是忽略或改写为文生图

#### Scenario: 多图编辑保留多模态输入语义
- **WHEN** 请求包含多张参考图或按顺序关联的遮罩图
- **THEN** 系统 MUST 保留 master 的多模态 Responses/chat 输入构造和遮罩说明语义，并保持参考图与遮罩图顺序对应

### Requirement: Agent 图片生成调用
系统 SHALL 提供 `image_generation_tool` 作为正式 Rich Tool，支持 prompt、模式、输出尺寸、数量、输出文件名以及当前 Run 可访问图片 Artifact 的参考/遮罩选择。工具 SHALL 在成功 observation 中输出模式、已生成数量和可复用 Artifact 信息，在失败 observation 中输出受控原因；不得将图片字节、Base64、上游 URL、storage locator、完整原始响应或完整 prompt 作为 observation 返回。

#### Scenario: Agent 基于当前图片 Artifact 发起图生图
- **WHEN** Agent 调用工具并传入当前 Run/session 中可访问的图片 Artifact ID
- **THEN** Java MUST 授权并解析这些图片输入后调用 Python，生成结果 MUST 登记为当前工具调用关联的 visible output Artifact

#### Scenario: Agent 引用不可访问图片时失败
- **WHEN** Agent 请求的图片 Artifact 不属于当前 Run/session、已软删除、不可见、非图片或超过输入预算
- **THEN** 工具 MUST 在调用 Python 前以受控错误结束，且不得泄露底层 storage locator 或尝试读取任意文件路径

### Requirement: Image Rich Tool 稳定过程与终态合同
系统 SHALL 使用独立版本化的 Image 私有 SSE 协议，稳定阶段 MUST 至少包含 `inputs_resolved`、`generation_started`、每张输出图片对应的 `artifact_created`、`completed` 和 `failed`。每个稳定事件 MUST 包含版本、execution identity、event identity、单调连续 sequence、时间、阶段、状态和受限摘要；Java MUST 校验协议版本、身份、事件顺序和终态一致性。

#### Scenario: 每张生成图片即时成为稳定 Artifact 事实
- **WHEN** 一次生成请求产生多张图片
- **THEN** Python MUST 对每张已成功物化的图片发送独立 `artifact_created` 事件，Java MUST 分别登记 Artifact 并在事务提交后发布对应 Live 事件

#### Scenario: 上游事件乱序时阻止错误投影
- **WHEN** Java 收到 sequence 不连续、重复冲突、未知阶段、错误 executionId 或非法 Artifact descriptor 的 Image SSE 事件
- **THEN** Java MUST 拒绝该协议流并以受控工具失败结束，且不得将未验证 payload 发布到 Live 或保存为 Replay 事实

### Requirement: Image 专属执行投影与历史回放
系统 SHALL 使用专属 Image execution 投影记录运行身份、模式、尺寸、输入数量、输出数量、回退标记、状态、摘要、错误和时间，并使用有序输入关联记录 reference/mask Artifact 角色。输出图片的位置与内容 SHALL 继续只由通用 Artifact Ledger 和 Storage 保存。History Replay MUST 从已提交的 Image runtime event 事实重建稳定过程，不得依赖浏览器 Live 状态、上游 URL 或图片 Base64。

#### Scenario: Live 中断后查看图片生成历史
- **WHEN** 图片生成在运行中或完成后客户端 SSE 断开，用户随后请求 session/run History Replay
- **THEN** 系统 MUST 从已提交的 Ledger、Image execution 与 Artifact 事实恢复已完成稳定阶段和可访问文件身份，而不重复调用图片模型

#### Scenario: 图片 Artifact 当前不可访问时保留历史身份
- **WHEN** 已生成图片 Artifact 后续被软删除或物理存储不可用
- **THEN** Replay MUST 保留历史阶段和图片身份，但 MUST 将公开访问 capability 降级为不可预览、不可下载且不暴露内部 locator

### Requirement: 敏感图片内容与内部存储信息隔离
系统 MUST 将图片二进制、Data URL/Base64、上游模型原始响应、上游临时 URL、`storageKey`、`storageRef`、对象 key、本地绝对路径和持久 preview/download URL 限制在受控内部实现或用户主动触发的内容响应中。上述字段不得存在于 Runtime Event、presentation、Ledger payload、Replay、Agent observation、最终 fileList 或持久前端状态。

#### Scenario: 大图片上游响应被脱敏
- **WHEN** 上游模型响应包含 Base64 图片或 data URL
- **THEN** 系统 MUST 在任何允许保留的调试摘要中以长度等受控描述替代正文，并把真实图片仅写入 Artifact Storage
