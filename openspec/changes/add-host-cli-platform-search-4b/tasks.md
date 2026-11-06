## 1. CLI 执行基础

- [x] 1.1 增加 master 对齐的 `HostCliProperties` 配置与 CLI 调用/结果/产物 DTO。
- [x] 1.2 增加 `CliExecutionPort` 与不经 Shell 的 `HostProcessCliAdapter`，实现 PATH 解析、cwd、环境变量、超时、输出采集和 `.ps1` 拒绝。
- [x] 1.3 将 CLI Port 与 Host CLI 配置接入本站 Spring 工具工厂和配置绑定。

## 2. Agent 工具与工作区适配

- [x] 2.1 按 master 搬用 `HostCliTool` 的 argv 合同、twitter/rdt 只读限制、代理传递和执行事实 observation。
- [x] 2.2 在工具工厂中仅为已准备工作区且实际可解析的白名单 CLI 装配 `host_cli`，默认配置候选为 `twitter`、`rdt`。
- [x] 2.3 将 CLI 新建工作区文件接入本站 Artifact 登记/交付合同，保留原始执行结果并返回相对路径和 Artifact 引用。

## 3. 验证与交接

- [x] 3.1 搬用 master 代表性单元测试并按本站模块、上下文与工具结果合同适配。
- [x] 3.2 运行定向测试、编译和 OpenSpec 校验，修复实现问题并完成任务清单。
- [x] 3.3 编写 4B 交接记录，区分离线完成事实、待用户配置的 CLI/登录态真实验收、阶段外缺口和已修复中间故障。
- [x] 3.4 用户在 Java Backend 实际运行环境安装并配置 CLI 后，执行真实 X/Reddit 搜索、读取、Agent observation 与 Live/Replay 验收，记录最终事实。
