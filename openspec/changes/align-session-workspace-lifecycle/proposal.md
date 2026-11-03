## Why

当前上传记录属于会话，但 Agent 工作区按 Run 建立并在结束时删除。下一轮只能重新选择、物化或按 Artifact ID 找回文件，无法像新版 master 一样继续列举、读取和修改同一会话的工作文件；材料工具还把 `inputs/` 限定为本轮选中项。

## What Changes

- 工作区按已授权的 sessionId 稳定定位，同一会话跨 Run 保留文件；Run 结束只释放运行时状态，会话过期或显式清理时再回收目录。
- 本轮 fileIds 仍决定 input Artifact 和用户消息中的重点清单；已经进入会话工作区的旧文件可由 Agent 按需发现，不把全部历史文件塞入每轮提示词。
- 材料工具使用同一会话工作区，可读取仍有效的旧输入、工作文件和已登记输出；新上传文件首次使用时按稳定 fileId 路径物化，不覆盖旧工作文件。
- 软移除会话文件后撤销其工作区输入副本；已登记 Artifact 保持原 Run 的不可变交付事实。现有上传表、Artifact Ledger 和受控下载接口继续使用。
- 调整工作区工具描述、前端文件选择提示及跨轮验证，明确本轮引用与会话文件可见性的区别。

## Capabilities

### New Capabilities

- `session-workspace-lifecycle`: 会话目录的持久化、旧文件发现与材料访问、文件移除和过期回收、跨轮文件事实。

### Modified Capabilities

无已同步的主规格；本变更明确取代首包变更中 Run 结束即清理工作区的旧合同。

## Impact

涉及 `RunWorkspaceService`、ReAct 准备/收尾、`MaterialFileAccessResolver`、`WorkspaceFileTool`、会话文件移除服务、工作区配置与相关 Java/Python 接入测试。Java/Python 继续使用相同绝对路径的共享卷；不新增数据库表，不更换上传 API 或前端 `fileIds` 请求字段。
