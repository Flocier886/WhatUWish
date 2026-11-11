## 1. 对照与桌面运行时

- [x] 1.1 核对 master 桌面模板、Python API、Java 暂停续跑与前端交互，并记录本站适配边界。
- [x] 1.2 搬用 E2B 复合桌面模板、构建与 smoke test 脚本，保留 3A 代码执行能力。
- [x] 1.3 接入 Python `desktop_session/open|close`，复用 owner 沙箱 lease/hold，覆盖健康检查和失败测试。

## 2. Java 接管与续跑

- [x] 2.1 建立桌面接管附属表、状态模型、存储接口与 owner/会话访问核对。
- [x] 2.2 接入 `RequestDesktopControl` 工具和 Python 桌面端口，仅在可执行时向主 Agent 装配。
- [x] 2.3 让 ReAct 独占接管调用、源 Run 等待结束、Working Memory/工具观察与 Ledger 状态保持一致。
- [x] 2.4 接入完成、待办查询和幂等续跑 API，验证重复提交、超时、失败与同会话继续。
- [x] 2.5 将接管事实投影到 Live/Replay，保留源 Run 与续跑 Run 的关联。

## 3. 工作台体验与验收

- [x] 3.1 对照 master 接管卡片和桌面预览，在本站对话与工作区实现桌面/移动端操作。
- [x] 3.2 验证刷新恢复、完成后续跑、失败与历史回放的前端状态和交互。
- [x] 3.3 运行 Java/Python/前端定向回归、构建及 OpenSpec 严格校验。
- [x] 3.4 构建并真实验收 E2B 桌面模板、noVNC、接管续跑闭环；分四类状态写交接。
- [x] 3.5 记录第 4 阶段后独立的 master 前端体验对照审计入口和优先级。

## 4. 同沙箱 Bash 补齐

- [x] 4.1 搬用 master 的 Bash 工具合同与 E2B `commands.run` 执行路径，接入本站同会话 owner、工作区和材料认证。
- [x] 4.2 返回真实退出码、stdout/stderr、超时；把本次 `outputs/` 变更经本站 Artifact 合同交付。
- [x] 4.3 验证 Bash 与代码执行共用沙箱、桌面接管后检查、失败和输出文件，并更新四类状态交接。
- [x] 4.4 对齐 master local shell、默认装配和 skill 目录视图，按本站已注册 skill 路径适配。
- [x] 4.5 对齐 master E2B skill 按需增量上传和远端修改回写，保留同沙箱与材料/Artifact 合同。
- [x] 4.6 运行 local/E2B skill 真实或定向验证，更新四类状态交接和对齐边界。
