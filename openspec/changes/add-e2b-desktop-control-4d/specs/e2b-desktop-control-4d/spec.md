## ADDED Requirements

### Requirement: 可视 E2B 桌面会话
系统 SHALL 在启用 E2B 桌面模板时，为当前 owner 打开与代码执行共用的沙箱图形桌面，提供可操作的 noVNC 地址，并在用户操作期间保持沙箱可用。

#### Scenario: 打开与关闭
- **WHEN** 经过授权的 Java 后端请求打开或关闭当前 owner 的桌面
- **THEN** Python 返回可用的桌面地址和 hold 截止时间，关闭时解除用户操作 hold

#### Scenario: 桌面不可用
- **WHEN** 后端不是 E2B、模板缺少桌面服务或 6080 健康检查失败
- **THEN** 请求返回明确失败，Agent 不进入虚假的待用户操作状态

### Requirement: Agent 请求与恢复
系统 SHALL 在可用时向主 Agent 提供 `RequestDesktopControl`，将人工操作请求作为独立等待状态持久化；用户完成后 SHALL 从同一会话继续执行，并让模型看到已完成的工具观察。

#### Scenario: 请求用户接管
- **WHEN** Agent 独立调用该工具并成功打开桌面
- **THEN** 当前 Run 以等待输入结束，接管记录、源工具调用和 Live/Replay 都可定位同一请求

#### Scenario: 完成与幂等续跑
- **WHEN** 用户对有权访问的待操作记录点击“我已完成”
- **THEN** 后端关闭 hold、只认领一次续跑，Agent 从同会话记忆继续检查结果；重复提交不产生第二个续跑

#### Scenario: 超时或失败
- **WHEN** 桌面打开失败、hold 过期或续跑失败
- **THEN** 前端和运行事实显示准确状态，不宣称操作完成或生成虚假的 Agent 结果

### Requirement: 同沙箱 Bash 操作
系统 SHALL 在代码执行能力可用时向主 Agent 提供 `bash`，沿用 local/E2B backend；E2B 模式与 `code_execution` 和用户接管共用会话沙箱。工具 SHALL 返回退出码、stdout、stderr、超时和本次生成的可交付文件。

#### Scenario: 接管后的检查
- **WHEN** 用户完成桌面操作且 Agent 调用 `bash` 检查沙箱浏览器或文件
- **THEN** 命令在同一 E2B owner 的会话目录执行，Agent 可看到实际执行结果并据此决策

#### Scenario: 命令失败或生成文件
- **WHEN** 命令以非零退出码、超时结束或在 `outputs/` 修改文件
- **THEN** 工具保留真实退出事实；仅本次有效输出经本站 Artifact 桥登记，不能凭成功文本伪造产物

#### Scenario: 本地 Bash 与 skill 目录
- **WHEN** backend 为 local 且 Agent 在会话工作区运行 shell 或引用已注册的 `skills/<name>/` 文件
- **THEN** 命令由 Python 服务在当前会话工作区执行，skill 链接在执行结束后清理，库中原文件修改被保留

#### Scenario: E2B skill 增量同步与回写
- **WHEN** Agent 的 E2B Bash 命令引用已注册 skill 并修改其中的文件
- **THEN** 执行前只推送所引用 skill 的必要文件，执行后把新增或变更文件回写对应 skill 库，不能把未注册 skill 路径作为可信输入

### Requirement: 工作台接管体验
系统 SHALL 在对话里呈现待操作原因与状态，在工作区提供交互桌面和完成入口，并在刷新或回放后恢复接管信息。

#### Scenario: 桌面与移动端操作
- **WHEN** 用户从接管卡片打开桌面
- **THEN** 工作区显示可点击的 noVNC 画面，并提供关闭预览、新窗口打开及明确的完成操作

#### Scenario: 历史与续跑
- **WHEN** 用户刷新页面或查看历史会话
- **THEN** 待操作记录和完成状态由后端 API/Replay 恢复，续跑结果显示在同一会话中
