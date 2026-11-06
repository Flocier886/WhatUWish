## Context

新版 master 已有独立的 `host_cli`：`HostCliTool` 只接收配置白名单中的程序名和 argv，`CliExecutionPort` 将领域工具与 `ProcessBuilder` 执行分开，`HostProcessCliAdapter` 负责 PATH 解析、工作目录、环境变量、超时和输出采集。master 默认允许 `twitter` 与 `rdt`，仅在可执行程序实际存在时将工具交给 Agent；搜索结果保留 CLI 原始文本，不构造统一帖子来源或固定多步流程。

本站使用 `BaseTool.execute(input, context)`、`ToolInvokeRequest`、`ToolResultPayload` 与 `DefaultToolRunner`；会话工作区由 `RunWorkspaceService` 准备，Artifact 有独立的内容存储、Ledger 和交付合同。4B 需优先搬用 master 的执行形态，并通过本站现有运行时完成产物登记，不引入 OpenCLI/浏览器接入（4C）或 E2B 桌面接管（4D）。

## Goals / Non-Goals

**Goals:**

- 在会话工作区直接运行已安装且明确允许的 `twitter`、`rdt` CLI；模型只传程序名、argv 和可选超时，不传 shell 字符串。
- 复用 master 的白名单、只读操作拒绝、进程超时、输出限长、代理环境和可用程序发现方式。
- 将 stdout、stderr、退出码、耗时、超时和截断事实保留在 Agent observation、结构化结果及既有 Ledger 路径中。
- 对命令在工作区内新建的普通文件复用本站 Workspace Artifact 登记和交付事件；只向模型返回相对路径、登记状态与 Artifact ID，不暴露宿主绝对路径或存储位置。
- 本阶段只做离线验证。CLI 安装、X 登录态及 Reddit 真实访问由用户随后配置后再验收。

**Non-Goals:**

- 不实现 OpenCLI、用户本机浏览器 Relay、云端 AgentBrowser 或 Hacker News；这些属于 4C。
- 不实现 E2B 桌面与人工接管；属于 4D。
- 不设计帖子统一 DTO、自动搜索到详情的固定工作流、Rich Tool 阶段事件或独立社交搜索 API。
- 不下载或安装外部 CLI，不在未具备平台条件时宣称真实搜索通过。

## Decisions

1. **按 master 直接搬 CLI Port、调用 DTO、配置和进程适配器。** 使用允许程序名单与逐项 `isResolvable` 检测，仅把当前运行环境真实可启动的白名单项加入 `host_cli` 参数枚举。未安装时不暴露一个必然失败的工具；不要求先安装 `opencli`。

2. **将 master 的绑定 AgentContext 方式适配为本站显式上下文。** 本站工具在 `execute(input, context)` 接收当前 context；cwd 从 `RunWorkspaceService.ROOT_ATTRIBUTE` 取值。仅在会话工作区已经准备后装配，避免访问项目目录或宿主默认目录。

3. **执行方式保持 argv，不通过 shell。** 进程适配器按 PATH 解析允许的可执行程序，传入独立参数，设置工作区 cwd；保留 stdout/stderr 分流、超时终止、输出上限及启动失败事实。请求代理复用本站 `ReactorConfig.webFetchProxy`；未配置时清除继承的代理环境变量，避免子进程意外使用旧代理。

4. **只读限制按 master 的社交 CLI 命令名单搬用。** 4B 仅将 `twitter` 和 `rdt` 纳入默认允许名单，并拒绝 master 已列出的写入类子命令。其余 CLI 参数由安装版本自己的 CLI 解析；不追加命令白名单、来源格式或固定步骤。

5. **使用本站工作区和 Artifact 登记合同。** 执行前后按 master 的浅层文件快照方式识别新建文件；通过 `WorkspaceArtifactRegistrationService` 对应当前 `host_cli` invocation 登记，沿用内容写入、幂等键、Artifact Ledger 和交付事件。登记失败不伪报成功，observation 会指出相对路径和登记失败，方便 Agent 进一步处理。此适配不向 CLI 禁止读取或写入工作区文件。

6. **不为 4B 引入新的配置密钥。** 配置只包含 enabled、allow、超时和输出长度等非秘密运行参数；外部 CLI 登录状态由其自身在 Java Backend 进程环境中的配置机制提供。真实验收前需确认 Java Backend 实际运行位置，并在该环境安装 CLI、准备所需登录态和网络/代理条件。

## Risks / Trade-offs

- [不同平台的 CLI 版本或登录态不同] → 代码仅依赖命令名与原始 CLI 结果；交接记录待测运行环境和安装要求，之后以实际命令做真实验收。
- [CLI 子进程可能生成大文件或大量文本] → 复用 master 输出上限和超时；Artifact 登记复用本站工作区大小、路径、内容校验与存储策略，登记错误在 observation 中显式返回。
- [ProcessBuilder 与 Windows 可执行封装方式存在差异] → 采用 PATH 中可直接启动的 CLI 程序，并通过本机现有可执行程序离线验证；不为 `.ps1` 引入 shell 执行。
- [CLI 的命令名称可能随版本变化] → 只复制 master 明确列出的写入拒绝项，不把搜索或详情子命令硬编码到本站合同；登录态测试时根据安装版本提供的 help 与真实命令验收。

## Migration Plan

本次无数据迁移。默认启用 `twitter`、`rdt` 白名单候选，但只有当前 Java Backend 环境解析到相应程序时才暴露工具。尚未安装 CLI 的部署继续使用现有能力且不出现不可用工具。用户随后在实际运行 Java Backend 的环境中按 master README 安装 `twitter-cli`、`rdt-cli`，配置各 CLI 所需登录态/代理后，再按真实命令执行 X 与 Reddit 验收。回滚可关闭 `reactor.host-cli.enabled` 或移除相应 `allow` 项。

## Open Questions

- 真实运行时是 Windows 宿主进程还是容器，需在用户配置 CLI 时确认，以便将程序和登录态放到 Java 实际可访问的环境。
- X 和 Reddit 的登录/公开读取能力因 CLI 版本、账号和网络而异；须在用户完成配置后按 CLI 实际输出确认，不作为离线代码验证结论。
