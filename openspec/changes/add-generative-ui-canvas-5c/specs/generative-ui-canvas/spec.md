## ADDED Requirements

### Requirement: GenUI 指南与组件发现

系统 SHALL 向具备会话运行时的 Agent 提供 `get_genui_guide` 和 `list_ui_components`，返回与实际渲染器一致的完整指南、组件种类及属性提示。

#### Scenario: 发现可用组件
- **WHEN** Agent 请求 GenUI 指南和组件目录
- **THEN** 返回可用于构造树的结构、交互动作、图表、教学与三维组件说明，且声明的组件实际可由前端渲染

### Requirement: 组件树发布

系统 SHALL 接受对象或 JSON 字符串形式的 GenUI 树，按 master 的 `GenUiSchema` 归一化并校验节点种类、数量和深度，成功后产生可回放的版本化树展示事实。

#### Scenario: 发布有效树
- **WHEN** Agent 调用 `emit_ui_tree` 传入有效 root 与可选 `canvas_id`
- **THEN** Agent 得到明确成功观察，用户在会话和工作台看到真实交互组件，Live 与 Replay 内容一致

#### Scenario: 非法树
- **WHEN** 树缺 root、节点 kind 不在目录、超过深度或数量预算
- **THEN** 工具返回明确失败，不出现成功的树展示事实

### Requirement: 增量更新与交互

系统 SHALL 支持 `emit_ui_patch` 的 `add`、`replace`、`remove`，按树与补丁的顺序重放；组件的局部动作 SHALL 在当前 UI 中执行，显式 `send_message` 动作 SHALL 使用现有会话发送入口。

#### Scenario: 追加补丁
- **WHEN** Agent 对已发布 canvas 发送合法 Patch
- **THEN** 当前树按补丁更新，历史回放重建相同末态且保留原始树

#### Scenario: 用户交互
- **WHEN** 用户点击按钮、填写表单、拖动教学控件或操作图表/三维场景
- **THEN** 可用的局部状态立即更新；只有显式发送动作才产生新的 Agent 消息

### Requirement: 展示与资源边界

GenUI 树 MUST 经后端版本化展示投影传给前端；前端 MUST 不读取账本、内部文件路径或未授权资源。无法识别的版本、非法 Patch 或资源加载失败 SHALL 显示可理解状态，不崩溃或伪造成功。

#### Scenario: 历史与失败
- **WHEN** 用户重开含树与补丁的历史 Run，或某个组件加载失败
- **THEN** 已确认的树仍可查看，失败原因只影响对应组件，文件和会话权限保持现有合同
