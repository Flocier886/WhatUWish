## ADDED Requirements

### Requirement: 图片生成工作台使用统一正式运行时
系统 SHALL 提供图片生成工作台，支持文生图、图生图、可选遮罩编辑和多张输出参数。每次工作台生成 MUST 通过本项目后端创建或使用 Run，并调用同一 Image Generation Rich Tool；工作台不得绕过 Java/Python 服务端配置、Artifact、Ledger、Live SSE 或 Replay 直接请求模型。

#### Scenario: 工作台发起文生图
- **WHEN** 用户在工作台填写 prompt、尺寸和数量后提交且未选择参考图
- **THEN** 系统 MUST 发起一个正式 Run 的 Image Rich Tool 文生图执行，并在结果中显示 Runtime 过程和正式 output Artifact

#### Scenario: 工作台发起图生图
- **WHEN** 用户在工作台选择参考图并提交编辑指令
- **THEN** 系统 MUST 先将参考图登记为当前 Run 的 input Artifact，再按 Artifact ID 调用同一 Image Rich Tool 的 edits 模式

### Requirement: 工作台参考图与遮罩交互迁入
工作台 SHALL 复用 master 的参考图队列、图片尺寸读取、Canvas 遮罩绘制、擦除、清空、遮罩持久化、红色半透明合成图和多图批量规划交互。遮罩 MUST 与参考图按顺序关联，并作为独立 input Artifact 或受控关联输入进入 Rich Tool，不得以长期前端 Data URL 或任意浏览器 URL 作为运行时真相。

#### Scenario: 用户对单张参考图绘制遮罩
- **WHEN** 用户在工作台对已选图片绘制红色遮罩并提交图生图请求
- **THEN** 工作台 MUST 生成与原图尺寸对应的遮罩输入、保留其与参考图的关联顺序，并由服务端将该输入作为正式 Artifact 传递给图片生成核心

#### Scenario: 批量图生图部分失败
- **WHEN** 工作台批量编辑多张参考图且其中一项生成失败
- **THEN** 工作台 MUST 保留已完成图片的 Artifact、过程与可访问结果，并对失败项展示受控错误；不得因单项失败丢弃其它已经提交的运行事实

### Requirement: 工作台图片结果与历史
工作台 SHALL 复用 Runtime Event、Artifact 文件卡、`image/v1` Renderer 和 History Replay 展示生成过程、结果画廊、预览、下载与历史分页。历史查询 MUST 使用服务端正式执行和 Artifact 事实，不得依赖前端 localStorage、浏览器 URL 缓存或模型上游 URL。

#### Scenario: 刷新页面后查看历史图片
- **WHEN** 用户完成图片生成后刷新页面并进入工作台历史
- **THEN** 系统 MUST 从服务端分页查询和 History Replay 恢复图片批次、状态、受控文件身份及当前可用的预览/下载能力

#### Scenario: 工作台不保存模型密钥
- **WHEN** 用户使用图片生成工作台
- **THEN** 浏览器 MUST 不要求、保存或传输图片模型 API Key 和服务端 Base URL；模型凭据 MUST 仅由 Python 服务端配置提供
