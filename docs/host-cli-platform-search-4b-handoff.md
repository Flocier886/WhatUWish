# 4B 宿主平台 CLI 阶段交接

记录日期：2026-11-06。OpenSpec：`openspec/changes/add-host-cli-platform-search-4b/`。当前分支：`261105-flocier-multi-source-search-tools`。本文件区分离线代码完成与依赖外部平台的真实验收；提交状态以 Git 为准，推送和归档尚未进行。

当前结论：4B 开发任务 10/10，本机 Windows 的 X/Reddit 搜索、读取与 Agent Live/Replay 已完成代表性真实验收；用户同意按开发顺序进入 4C。Reddit 依赖未合并上游 PR，生产部署和用户最终验收仍待确认。

## 已验证的完成事实

- 已按新版 master 的 `HostCliTool`、`CliExecutionPort`、`CliInvocation`/`CliResult`、`HostProcessCliAdapter` 和 `HostCliProperties` 搬用宿主 CLI 执行链，并适配本站 `BaseTool.execute(input, context)`、`ToolResultPayload` 与 `DefaultToolCollectionFactory`。默认白名单候选是 `twitter` 和 `rdt`，仅在会话工作区已准备且程序实际可解析时向 Agent 注册 `host_cli`。
- CLI 参数按 argv 进入 `ProcessBuilder`，不通过 Shell；支持 master 的只读命令拒绝项、默认 120 秒/最大 300 秒超时、200000 字符输出上限、stdout/stderr 分流、进程退出码、耗时、超时和截断标记。代理沿用 master 的 `autobots.autoagent.web_fetch_proxy` 键；未配置时清除子进程继承的 HTTP(S)/ALL_PROXY。
- CLI 在当前会话工作区新建 `outputs/` 文件时，复用本站 `WorkspaceArtifactRegistrationService` 的内容存储、可信工具调用核对、Artifact Ledger 和交付事件；observation 仅含相对路径、登记状态和 Artifact ID。登记失败保留 CLI 原始执行事实，明确标记文件未登记，不虚构可交付产物。
- `mvn -o -DskipTests -pl ai-agent-station-study-app -am compile` 已通过。定向测试命令（带 `-DskipTests=false`）已通过 16 项、0 失败：`HostProcessCliAdapterTest`、`HostCliToolTest`、`DefaultToolCollectionFactoryTest`、`WorkspaceArtifactRegistrationServiceTest`。其中验证了 argv、超时、输出截断、环境变量、`.ps1` 拒绝、白名单、只读限制、工具可用性、CLI 执行事实、真实工作区 Artifact 登记，以及登记失败时仍保留原始输出。`openspec validate add-host-cli-platform-search-4b --strict --json` 通过。
- 用户随后授权在当前 Windows 开发机安装 CLI：`uv tool install twitter-cli` 安装 `twitter-cli==0.8.5` 并生成 `twitter`，`uv tool install rdt-cli` 安装 `rdt-cli==0.4.1` 并生成 `rdt`。`uv tool list` 与两个入口文件检查均通过。已运行 `uv tool update-shell`，当前用户的 PATH 包含 `C:\Users\30577\.local\bin`；既有终端、IDE 和 Java 后端须重启才能继承更新。
- 两个 CLI 的 `--help` 在当前 Windows GBK 进程中直接执行会因帮助文本中的 emoji 抛出 `UnicodeEncodeError`；临时设置 `PYTHONIOENCODING=utf-8` 后均成功输出命令列表。已将同名 UTF-8 设置写入当前 Windows 用户环境，仍需由重启后的 Java 后端进程确认继承。安装阶段尚未尝试读取浏览器 Cookie、运行登录命令或修改 X/Reddit 登录态。
- 用户在 Firefox 登录两站后，`rdt status --json` 返回 `authenticated=true`、`cookie_count=8`；`rdt sub python --limit 1 --json` 和从该列表取得公开帖子 ID 后执行的 `rdt read <id> --limit 2 --json` 均返回 `ok=true`。X 在本机系统代理下 `twitter status --json` 返回 `authenticated=true`，`twitter user OpenAI --json` 返回 `ok=true`。只设置通用 `HTTP_PROXY`/`HTTPS_PROXY` 也能让 X CLI 认证和搜索成功，与本站 `host_cli` 的代理传递方式兼容。
- 继续核对上游后确认：PyPI 在本次测试时提供的最新 `twitter-cli` 是 `0.8.5`，而 master Dockerfile 固定 `0.8.6`；上游 `public-clis/twitter-cli` 提交 `7c634e0d396b1e7af9f63315b414925fe4f29ae7` 可构建为 `0.8.6`。隔离 `uvx` 和随后用户级固定安装均真实执行 `twitter search OpenAI --max 1 --json`，各返回 `ok=true`、1 条结果；只用通用 `HTTP_PROXY`/`HTTPS_PROXY` 的已安装版本搜索也返回 1 条。`twitter user OpenAI --json` 已验证公开资料读取。
- PyPI 在本次测试时提供的最新 `rdt-cli` 是 `0.4.1`；上游 `main` 已标为 `0.4.2`，但仍没有搜索 403 修复。上游未合并 PR [#28](https://github.com/public-clis/rdt-cli/pull/28) 的提交 `1735fa6b3ce8af9c97d8f170a3b0ba0c2cb8a5ad` 在搜索 403 时回退 `api.reddit.com`。从该提交下载的 GitHub 归档 SHA-256 为 `3A6652995F52C2160063C21CED37BD03F99AACA7F29A2706FFA1121F63F33EC5`；隔离 `uvx` 和随后用户级固定安装均真实执行全站搜索，返回 `ok=true`、1 条结果；隔离版块内搜索也返回 1 条。`rdt sub` 与 `rdt read` 的真实读取已通过。该构建尚未发布为正式 PyPI 版本，不能把 `rdt-cli==0.4.2` 当成可从 PyPI 获取的修复版。
- 本机以 `dev` profile 构建并启动 Java Backend，构建 `mvn -o -DskipTests -pl ai-agent-station-study-app -am package` 成功。启动进程临时继承 CLI 可执行目录、`PYTHONIOENCODING=utf-8`、Firefox 登录态及通过 `autobots.autoagent.web_fetch_proxy` 传入的本机代理。正式 `POST /api/v1/runtime-events/run` 发起 X Run `40659ecf-02b3-4f5c-806c-f12da3289688`：Agent 首次误用 `--limit` 收到失败 observation，随后调用 `twitter search --help` 并改用 `--max 1 --json` 搜索成功，Run 状态 `COMPLETED`。Live SSE 22 个事件包含工具结果与完成事件；History Replay 12 个事件、三次 `host_cli` 状态 `FAILED, SUCCEEDED, SUCCEEDED`，各结果有 observation、toolInvocationId、toolCallId 和 `RUN_COMPLETED`。模型第三步曾因上游读取超时重试，最终恢复并完成。
- Reddit Run `3c79b6ff-478e-426b-9bc3-dfbfc98437a8` 一次 `host_cli` 搜索成功，Run 状态 `COMPLETED`；Live SSE 12 个事件包含工具结果与完成事件，History Replay 6 个事件包含 `host_cli` 的 `SUCCEEDED` observation、调用 ID 和 `RUN_COMPLETED`。上述验证未执行平台写入类命令，也未把 Cookie 或代理值写入仓库。

## 属于 4B 但尚未完成

- **用户最终验收与生产部署策略：** OpenSpec 实施和本机代表性真实验收已完成，用户同意进入 4C，但最终验收、推送和归档仍待后续确认。Reddit 搜索修复仍为未合并 PR，正式发行版未包含该修复；生产部署前需选择可复现的已审核固定提交，或等待上游合并发布后重新验收。master Dockerfile 的 `twitter-cli==0.8.6` 在本次 PyPI 查询中也不可下载；Linux 容器应明确安装来源、固定提交/校验值及镜像构建方式，不能直接照抄现有版本号并宣称可部署。
- **上线运行条件：** Linux 虚拟机容器中的 CLI、PATH、编码、网络代理和登录态须独立配置并真实复测，Windows 用户级安装不会进入容器。当前本机 Firefox 登录态可用于单人开发验收，不构成项目级、多用户账号管理；Edge 的 Cookie 解密兼容性仍有缺口。该范围不得因本机搜索成功而标记生产就绪。

### 后续复查雷点

- **版本与安装来源：** `uv tool install` 从 PyPI 得到的 `twitter-cli 0.8.5` 搜索 404、`rdt-cli 0.4.1` 搜索 403；本机可用的 X `0.8.6` 来自上游固定提交，Reddit `0.4.2` 来自未合并 PR，不能依版本号推断公开发行版或 master 容器可用。上游发布或平台接口变化时，重新核对来源、固定提交、命令格式和真实搜索。
- **运行环境与身份：** CLI 读取 Java Backend 所在机器的 PATH、浏览器 Cookie 和网络环境。Firefox 登录态在本机可用，Edge Cookie 解密失败；重启后端、改用容器或部署到另一台机器都要重新验证编码、代理与登录态。当前没有项目级用户账号状态管理。
- **工具边界：** `host_cli` 返回第三方 CLI 的原始结果，模型可根据错误和 `--help` 修正参数；只读拒绝项按 master 已知命令搬用。CLI 接口升级、站点反爬或账号风控仍可能让既有命令失效，不应把一次真实成功当作长期稳定保证。
- **4C 重叠关系：** OpenCLI/浏览器路线可能覆盖部分 X、Reddit 只读场景，并可改善浏览器登录态使用体验；本地 master 的独立 `host_cli` 仍明确装配 `twitter`、`rdt`。4C 须核对取得的 OpenCLI 版本、实际站点命令和登录态后才能判断覆盖范围；不能预先宣布它完整替代 4B，也不以 4B 的部署缺口阻止 4C 开发。

## 执行中发现但不属于 4B 的问题

- OpenCLI 浏览器、用户本机 Relay、AgentBrowser、Hacker News 与其他平台来源归 4C；E2B 可视桌面和用户接管归 4D。第 4 阶段完整覆盖清单继续以 `docs/stage-4-master-capability-inventory.md` 为依据，不以 4B 对齐 X/Reddit 宣称整个阶段完成。

## 已修复且不应重复挂账的中间故障

- 初次编译发现本站 `ReactorConfig` 缺少 master 的 `webFetchProxy` 字段，已按 master 配置键补入可选字段；重新编译全模块通过。
- 初次定向 Maven 命令因本站 app POM 默认 `skipTests=true` 而只编译未运行测试，已显式加 `-DskipTests=false` 运行测试；结果见上。PowerShell 中逗号分隔的 `-Dtest` 参数已改为引号包裹。
- Edge 打开时第三方 Cookie 提取遇到文件占用并要求管理员权限；关闭所有后台 Edge 进程后，X 仍报 `Unable to get key for cookie decryption`，Reddit 也未提取到可用 Cookie。改用用户已登录的 Firefox 后，两个 CLI 都取得会话；Edge 解密兼容性本身仍列于上线运行条件，不误记为已修复。
- 原始 PyPI `twitter-cli 0.8.5` 在已认证情况下搜索返回 X API 404；上游 `0.8.6` 真实搜索通过。原始 PyPI `rdt-cli 0.4.1` 在已认证情况下搜索返回 403；上游未合并 PR #28 的回退版本真实搜索通过。两个失败均已定位到第三方 CLI 与平台接口变化，本站 `host_cli` 不需要额外编造搜索端点。
- X Agent 首次猜测 `--limit` 导致 CLI 参数错误，随后根据真实错误调用 `twitter search --help`，改用 `--max 1 --json` 并成功搜索；不得把首次失败重复登记为当前阶段未完成。模型第三次决策曾遇到上游读取超时，自动重试后 Run 最终完成。
