# 优化聊天输入区与空状态 UI 任务

## 进度

- [x] 1. 调整主工作区滚动与输入区常驻布局
- [x] 2. 替换 Agent 原生 select 为自绘浮层菜单
- [x] 3. 收敛新对话空状态标题并删除大 logo
- [x] 4. 更新样式与响应式规则
- [x] 5. 更新测试并执行验证

## 1. 调整主工作区滚动与输入区常驻布局

- [x] 修改 `frontend/src/app/App.tsx`，将 `ConversationStream` 包进独立 `.conversation-scroll`，让 `TaskComposer` 成为底部常驻兄弟节点。
- [x] 修改 `frontend/src/styles/index.css`，让 `.chat-main` 使用 column flex 布局，`.conversation-scroll` 独立滚动。
- [x] 移除或覆盖 `.task-composer` 的 sticky 依赖，避免被历史滚动影响。

## 2. 替换 Agent 原生 select 为自绘浮层菜单

- [x] 修改 `frontend/src/features/agents/TaskComposer.tsx`，移除可见原生 `select`。
- [x] 新增自绘 Agent 触发按钮和浮层菜单。
- [x] 菜单选项展示 Agent 名称、ReAct/兼容模式说明和当前选中勾选态。
- [x] 保持 `onSelect(agentId)`、`selectedAgentId`、`selectableAgents` 的现有数据流。
- [x] 无可用 Agent 时展示温和空态，并禁用发送。

## 3. 收敛新对话空状态标题并删除大 logo

- [x] 修改 `frontend/src/features/conversation/ConversationStream.tsx`，删除 welcome 大 logo DOM。
- [x] 保留轻量 `新对话` 标识，可使用文字或小表情。
- [x] 修改欢迎标题为更克制的字号和间距。

## 4. 更新样式与响应式规则

- [x] 在 `frontend/src/styles/index.css` 中新增 Agent 菜单卡片、选项、说明、勾选态样式。
- [x] 调整 welcome 标题、副标题、建议胶囊间距。
- [x] 调整桌面与移动端 composer 布局，确保无横向溢出。

## 5. 更新测试并执行验证

- [x] 更新 `frontend/src/features/agents/TaskComposer.test.tsx` 中 Agent 选择相关断言。
- [x] 如空状态文案/标题变化影响测试，更新 `ConversationStream` / `App` 测试。
- [x] 运行 `npm run lint`。
- [x] 运行 `npm test -- --run`。
- [x] 运行 `npm run build`。
- [x] 将本任务清单完成项标记为 `[x]`。

## 完成标准

- [x] 输入区在历史消息滚动时始终位于主工作区底部。
- [x] Agent 下拉不再显示浏览器原生 select UI。
- [x] Agent 菜单视觉接近参考产品的圆角卡片浮层。
- [x] 新对话空状态没有大 logo，标题尺寸更克制。
- [x] lint、test、build 全部通过。

## 2026-07-24 返工任务

- [x] 6. 重构 `App.tsx` shell，使桌面侧栏占满视口高度，顶部栏只作用于右侧工作区。
- [x] 7. 收束滚动容器：禁止 body/chat-main 产生页面滚动，只保留 `conversation-scroll` 一个历史滚动条，并将滚动条视觉位置移到右侧。
- [x] 8. 压缩 `TaskComposer` 默认高度、宽度、工具栏和底部提示密度。
- [x] 9. 修复 Agent 菜单被输入区裁切的问题，降低菜单选项字号和高度。
- [x] 10. 桌面态隐藏无效三横杠按钮，移动端保留真正可用的导航入口。
- [x] 11. 运行 lint、测试和 build 验证返工结果。
