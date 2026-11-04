## 1. master 搬运与 Python 内核

- [x] 1.1 记录 master `code_interpreter`、`CIAgent`、prompt、模型、文件及测试的搬运/适配清单。
- [x] 1.2 搬运多步循环、最终答案判定和完整 prompt，复用 3A 本地/E2B 执行器并验证步骤间状态与错误修正。
- [x] 1.3 接通本站现有模型配置与独立可选覆盖，固定步骤、时限和输出预算；配置不足时明确失败。

## 2. 会话与流式接入

- [x] 2.1 实现认证的 Python 3B 流式入口，服务端接收授权工作区/输入，推送有界步骤、明确终态及取消。
- [x] 2.2 在 Java 工具集合显式装配 `code_interpreter`，保留 `code_execution`，绑定会话身份与文件权限。
- [x] 2.3 将步骤事实接入本站 Live/Replay 和有界 observation；只在确认终态后交付有效 `outputs/` 文件与报告。

## 3. 验证与交接

- [x] 3.1 搬运并适配 master 多步、权限恢复、API、输出和模型关键测试；增加本站 Java/Python 合同测试。
- [x] 3.2 运行定向回归和真实 CSV/Excel 多步 Agent 验收，覆盖错误修正、图表/报告、取消、Live/Replay 与 Reader/download。
- [x] 3.3 完成 OpenSpec 严格校验和四类状态交接，准确记录生产部署与用户验收边界。

## 4. Java Rich Tool 分层修正

- [x] 4.1 将 `code_interpreter` 归入本站 Rich Tool 运行链，移除普通 Runner 的专属特判与 ThreadLocal。
- [x] 4.2 将私有 SSE 移到专属客户端，抽取 3A/3B 共用的文件持久化与批量登记能力。
- [x] 4.3 回归流协议、步骤事实、文件失败补偿和 Rich Tool 终态，更新本阶段交接。
