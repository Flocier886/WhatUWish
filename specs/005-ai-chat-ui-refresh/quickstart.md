# Quickstart: AI Chat UI Refresh

## Prerequisites

- 已安装 `frontend/node_modules`
- 当前开发环境可运行 Node/npm
- 可选：后端服务可用；若不可用，可使用 Demo runtime 验证 UI

## Start Frontend

```powershell
cd D:\JavaStudy\ai-agent-station-study\frontend
npm run dev -- --host 127.0.0.1 --port 5174
```

打开：

```text
http://127.0.0.1:5174/
```

## Manual Validation Scenarios

### Scenario 1: 空会话首屏

1. 打开前端页面。
2. 新建一个空会话，或切换到无历史消息的会话。
3. 验证：
   - 页面主区有居中欢迎标题。
   - 标题下有简短副标题。
   - 有 4 个以上建议提示胶囊。
   - 输入区为大圆角卡片，视觉上明显是主操作入口。
   - 页面整体接近主流 AI 对话应用，而不是后台控制台。

### Scenario 2: 侧栏展开与收起

1. 在桌面宽度打开页面。
2. 查看左侧栏。
3. 点击收起按钮，再点击展开按钮。
4. 验证：
   - 展开态包含品牌、新建聊天、搜索入口、历史会话和用户状态。
   - 收起态不破坏主对话区。
   - 当前会话选中态清晰。

### Scenario 3: 输入区功能保持

1. 在输入框输入一段任务。
2. 切换 Agent。
3. 调整最大步数。
4. 点击发送。
5. 验证：
   - 任务提交仍走当前会话。
   - 提交期间按钮进入 loading/disabled 状态。
   - 提交后输入框清空。
   - 未输入内容或无 Agent 时有错误提示。

### Scenario 4: 对话流和执行活动

1. 打开包含历史运行事件的会话。
2. 查看用户消息、Agent 消息、工具调用、artifact 和错误状态。
3. 验证：
   - 消息气泡与头像层级清晰。
   - 工具和 artifact 默认显示摘要。
   - 展开活动详情后仍不显示本地 storage 路径或 artifact 正文。
   - 错误提示不撑破布局。

### Scenario 5: 响应式

1. 在浏览器开发者工具中切换到约 `390x844` 视口。
2. 打开/关闭会话导航。
3. 输入较长任务。
4. 验证：
   - 无横向滚动。
   - 输入区工具栏可换行。
   - 移动导航可关闭。
   - 核心对话内容始终可读。

## Automated Checks

```powershell
cd D:\JavaStudy\ai-agent-station-study\frontend
npm run build
```

可选相关测试：

```powershell
cd D:\JavaStudy\ai-agent-station-study\frontend
npm test -- --run
```

## Expected Outcome

- 现有功能骨架不变。
- 用户第一眼能感知 UI 质量提升。
- 空状态、侧栏、输入区、对话流、响应式均统一在同一套现代 AI 应用视觉语言下。
