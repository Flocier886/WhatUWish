# 4C OpenCLI 浏览器与平台来源交接

当前 Kernel Key 已从 Python 私密文件迁至 Java 自己的私密文件；原始实施过程仍按下文保留，当前启动位置以 `docs/local-runtime-readiness-audit-2026-11-13.md` 为准。

记录日期：2026-11-06。OpenSpec：`add-opencli-browser-platform-sources-4c`。
本阶段以新版 master 的 Browser Relay、Agent Browser、OpenCLI argv 与前端连接入口为目标，
本站只使用固定 `local-developer` owner 的本地单用户模式。未提交、推送或归档；最终验收仍由用户决定。

## 已验证的完成事实

- Java 已接入本机扩展配对、WebSocket、内部 RPC、owner 归属，以及可选 Kernel 创建/恢复/重置与映射持久化；
  OpenCLI 可解析且 Relay 在线时装配 `browser`，OpenCLI 可解析且 Kernel 有 Key 时装配 `agent_browser`。
- 工具复用 master 的 argv 补全、CLI 环境变量和超时思路；本站保留 stdout/stderr、退出码、耗时、超时、截断。
  `cookies/eval/exec` 的日志、Ledger 参数和工具结果均脱敏；CDP WSS 只进入子进程环境。
- 页面树经通用工具结果进入 Runtime Event/Replay 投影；包含 `imageBase64` 的 JSON 截图按本站 Artifact
  登记入口处理，工具结果只留 artifactId。结果合同先经定向测试验证，本机与 Kernel 的真实
  Ledger/Reader 截图往返也已完成，具体 Run 与 Artifact ID 见下文。
  前端新增配对/断开和 Agent 浏览器实时画面/重置入口。
- 本轮 Java 多模块编译及 14 个 OpenCLI/Relay/Kernel 定向测试通过；前端生产构建、
  TaskComposer/浏览器控件 5 个交互测试通过；此前 4C 文件定向 lint 通过。
  站点来源和缺口逐项列在 `docs/opencli-4c-source-audit.md`。
- 已核对 cute-agent GitHub 公开的定制 `adapter-host/` 与 `browser-extension/` 源码：网页配对消息已对齐扩展的
  `cute`/`cute-extension`，Java 增加扩展弹窗 `/api/agent/browser/claim` 兼容入口；用户安装步骤见
  `docs/opencli-4c-local-runtime-setup.md`。前端 2 项配对定向测试、生产构建和 OpenSpec 严格校验通过；
  这些是离线协议适配，不代表已完成浏览器真实验收。
- 2026-11-10 已将固定提交的公开源码下载到本站 `.local-opencli/` 并构建命令端与扩展：
  OpenCLI `--version` 返回 `1.8.8`，`list` 和 Reddit `--help` 正常；上游 Relay 6 项测试与扩展类型检查通过。
  本站开发配置已指向该命令端，4C Java 定向测试 9 项通过，原先缺失的 Maven WebSocket 依赖已补齐。
- 本地前端与 Java 后端分端口运行；本站浏览器配对及 Agent 浏览器 Controller 已按既有前端接口惯例增加 CORS 声明，配对 Controller 跨域响应定向测试通过。
- 固定版本 manifest 已确认 V2EX、雪球命令入口，修正旧目录盘点的遗漏；RSS、Telegram 未找到同名入口。
- 2026-11-10 用户已在 Edge 加载定制扩展并登录 Reddit、X；Java 后端 `8091` 的 Relay 状态确认在线。
  定制 OpenCLI 真实读取 `hackernews best --limit 3`、`reddit whoami`、`twitter search OpenAI --limit 3`
  和 `twitter tweets OpenAI --limit 2`；X 返回真实帖子及链接。本站 ReAct Run
  `63b5ca06-041a-4a7b-8f91-e6d284cf2750` 发现并调用 `browser`，SSE 含工具结果和 `RUN_COMPLETED`；
  第二个 Run `5496b7df-63cf-403c-90dc-dd484457b3a9` 用同一文件会话令牌验证历史回放 API 返回
  `COMPLETED`。这些证据覆盖本机代表性路径，不代表所有站点已验收。
- 通用 `browser screenshot` 已真实确认：未指定路径时固定 CLI 返回约 20 万字符的裸 base64，
  不能由原先只识别 JSON `imageBase64` 的登记逻辑处理。本站现为该命令指定会话 `outputs/` PNG 路径，
  再沿现有 Artifact 登记链处理；固定 CLI 对显式路径实测写出 153558 字节 PNG，新增文件输出回归测试通过。
- 用户已重新配对，真实 Agent Run `931f3a7f-f9bc-4c53-96f2-58f027edf98b` 成功调用通用截图；
  `TOOL_RESULT`、`ARTIFACT_CREATED`、`RUN_COMPLETED` 均引用同一 Artifact
  `02315ede-9f95-3224-914f-b74a54f603a0`。metadata 返回 `image/png`、`image/v1`、
  `AVAILABLE`，Reader 预览返回 180913 字节及正确 PNG 签名；携带会话令牌的 Replay 包含产物事件。
  首个 Run 只执行到 `screenshot --help`，暴露帮助命令被误判为截图的中间故障；源码已修正，
  显式启用 Maven 测试后 `OpenCliBrowserToolTest` 7/7 通过，Kernel 配置时已重新打包部署。
- 逐站抽样的实际结果见 `docs/opencli-4c-source-audit.md`；初测时小红书、LinkedIn 缺登录态，
  GitHub Trending、V2EX 曾请求失败，后续复测状态见下文。本站 Kernel 数据库表已执行建表脚本并核实存在。
- Reddit `read 1xs92yt --limit 2` 已返回真实帖子及评论，进一步确认失败集中在部分 `.json` 接口。
  YouTube Agent Run `cdfc65aa-1082-432f-9c0e-91ba66f54294` 调用 `browser` 搜索、收到两条视频观察，
  最终回答正确引用标题和链接。其余平台的登录态与网络失败已逐站记录，不能据此宣称对应命令可用。
- Kernel Key 已移入项目既有、被 Git 忽略的 Python `config/application.local.yaml` 的
  `reactor.agent-browser` 段；Spring Boot 从该文件可选导入配置，先前新建的根目录 `.env.local`
  已删除。`git check-ignore` 已确认私密配置不会提交，Python 配置解析及 Java 重启后的
  Kernel `ensure` 均通过。Kernel API 认证成功，用户 Key 所属 Project 中已创建
  master 默认的 `agent` Profile。真实 `ensure` 创建云端会话，连续调用复用同一会话，本地映射状态一致；
  实时画面 URL 返回 HTTP 200。Agent Run `fcc505c3-0932-4cff-a578-76fa9ec5d0c1` 通过
  `agent_browser` 打开 `example.com` 并读取 `Example Domain` 页面状态；重置清除映射并在重建时取得新会话。
  Agent Run `d32a3765-b788-4a20-9b47-0648c779f3b1` 的云端截图登记为
  `7fe892b5-325e-321d-bb80-398629a7e146`，metadata 为 `image/png`、`image/v1`，
  Reader 返回 120183 字节及正确 PNG 签名，Run 末态携带同一产物 ID。
- 用户在 Edge 补充登录后，固定版定制 OpenCLI 的微博 `search OpenAI --limit 2` 返回帖子，
  小红书 `whoami` 确认登录、`feed --limit 2` 返回真实笔记，LinkedIn `whoami` 确认登录。
  Hacker News `best/read`、Stack Overflow `search/read`、B 站 `search/video`、YouTube `search/video`、
  GitHub Trending `repos`、X `search/tweets`、雪球 `hot-stock/stock` 也各有实际读取结果；
  逐命令证据和限制见来源盘点，不等同于各平台全部命令可用。
- V2EX `hot --limit 2` 在给固定 OpenCLI 子进程传入当前 Windows HTTP(S) 代理后返回真实主题。
  同一 Java Backend 的 Agent Run `a6d55fb1-fed1-40c6-b25a-6e0b8d161647` 确实调用 `browser`，
  但其进程未带该代理，`TOOL_RESULT` 保留连接超时事实，Agent 最终没有编造主题。
  OpenCLI 上游 `node-network.ts` 已支持代理环境变量，本站 `CliExecutionPort` 也会继承 Java 进程环境。
- 使用带代理的备用 Java 后端 8092 和临时隔离 Edge 扩展，真实 Agent Run
  `7358ccd3-bf93-4705-9756-816feec274a7` 的 `agent_browser` 及 Run
  `e94470a7-0e05-4096-84fc-ba1e737708a4` 的本机 `browser` 均执行
  `v2ex hot --limit 2` 成功，observation 和最终回答包含两个真实主题。
  同一备用后端较早的本机 Run `8b3cf29c-7e68-431b-89fb-4d30693ba505`
  曾连接超时；随后无需改动配置即成功，不能把第一次失败归为代理没有传给子进程。
  原 8091 的 Edge 配对未切换，备用后端和临时浏览器只用于验收。
- 对照 cute-agent 固定提交，Reddit、小红书、LinkedIn、雪球和 V2EX 的上述站点适配器文件
  与本站运行时逐字相同；其命令差异来自当前外部站点、网络或浏览器条件，不能声称
  master 在相同环境下一定成功。
- 跨来源 Agent Run `9ab187ec-b332-4539-9f51-067602ab1459` 在 10 步预算下自主调用
  `browser`，取得 Hacker News 原文与 X 帖子链接；X 首次请求超时后，Agent 调整查询重试并成功回答。
  6 步预算的前次运行在查看命令帮助及完成 Hacker News 后结束，尚未查询 X。本站前端和 Java
  开发默认步数已调为与 master 基础 Agent 一致的 10；这提高了多来源任务的完成机会，
  但不保证每次外部请求成功。上述真实 Run 显式指定 10 步；当前 8091 旧进程须在下次正常重启后
  才能采用新的 Java 默认值，重启后需重新配对 Edge 扩展。
- Kernel 云端 `agent` Profile 与本机 Edge 不共享 Cookie。Agent Run
  `58a1854a-6751-4af1-8108-3da2caf6e5a8` 调用云端 `twitter whoami` 返回
  `AUTH_REQUIRED`；云端公开页、实时画面和截图链路此前已经通过。用户暂不在 Kernel 中登录 X，
  云端私域搜索因此没有验收。
- 2026-11-13 用户 Run `292a12db-2c0c-4550-9f2a-3e0957cedb48` 追问 X 原帖时，Relay 已在线，
  `host_cli` 和 `browser` 均向 Agent 可见。Agent 先调用宿主 `twitter` CLI：一次把引号当 argv 内容导致参数解析失败，
  修正后又遇到 X 请求连接超时。随后 `browser list` 虽成功，却把全量命令列表截断在约 20 万字符，
  模型观察中没有 `twitter/search`；10 步预算结束时只能交付媒体转述，未取得 X 原帖。
  同一已连接 Edge/Relay 下，直接运行固定 OpenCLI 的 `twitter search 'Jensen Huang' --limit 3 -f json`
  已返回帖子正文、时间和 X 原帖 URL，证明 4C 当前 X 搜索链可用。这是直接 CLI 验证，不等于该 Run 的 Agent 成功。

## 本阶段待完成及条件

- 4C OpenSpec 实施任务 20/20 已完成，代表性本机与云端 Agent 链路已真实跑通；用户最终审核与验收尚未完成。
  用户审核代码和上述真实结果后，才能将本阶段标记为最终验收。
- 针对上述 Run，master 的 `browser` 说明原本要求先 `list`，而两边都自动补 `-f json` 且只保留约 20 万字符。
  固定版 OpenCLI 的 `list -f json` 实测约 135 万字符，`list -f table` 约 10 万字符，前者必然截断且可能丢失目标站点。
  OpenCLI 上游 `--help` 约 4 千字符并列出站点名；`twitter --help` 的原生文本约 7 千字符，
  `twitter search --help -f yaml` 约 3 千字符并包含查询词与筛选参数。
  本站自动补 JSON 的逻辑现跳过帮助请求，保证 Agent 只传 `--help` 时仍得到上游紧凑文本；
  普通查询结果继续自动补 JSON。Reddit、GitHub、YouTube、微博、小红书、雪球和 B 站的站点文本帮助
  实测约 1 至 3 千字符。`browser` 和 `agent_browser` 统一引导使用这三级上游帮助，`host_cli` 说明浏览器登录态边界，
  不再只对 X 单独写搜索指令。主 ReAct 提示词已改用 master `AgentPrompt.REACT_SYSTEM_PROMPT` 主体，
  只将本站不存在的技能工具名及可选 memory 前提做适配；开发和测试 YAML 中的旧自写覆盖已移除。
  Java 多模块编译及 `OpenCliArgvTest`、`ReactPromptTemplateRendererTest`、`HostCliToolTest`、
  `OpenCliBrowserToolTest` 共 18 项通过，
  `git diff --check` 通过。当前 `8091` 仍是修改前进程；重启 Java、重新连接浏览器后，
  仍需真实 Agent 复测 X 原帖搜索，并抽查另一站点，才能确认模型按分层帮助自然使用 4C。

## 已知来源能力边界（不阻塞 4C）

- 下列站点命令和部署环境有明确限制，不能误报为已通过。来源范围以逐站审计为准。
- Reddit `whoami` 证明登录态可读，但 `reddit search OpenAI --limit 3` 和 `reddit hot --limit 3` 均在
  适配器解析 JSON 时失败。通过同一 Edge 扩展会话检查 `/search.json`，实际响应为 HTTP 403、
  `text/html`，不是 Relay 断线；上游 `clis/reddit/search.js`、`hot.js` 直接调用 `.json` 并执行
  `res.json()`。固定 cute-agent 公开源码当前仍相同；OpenCLI 新版已增加网络安全拦截分类和网页搜索路径，
  依赖新版共享模块及运行时。已在同一已登录 Edge 会话只读探测：`/search/?q=OpenAI&type=posts`
  返回 HTML 200，但 `/search.json`、`/hot.json` 和新版网页搜索补全所需的 `/by_id/...json`
  均返回 HTML 403。直接搬新版 `search.js` 仍会在结果补全时失败。需等待站点/网络条件恢复，
  或上游提供不依赖被拦截接口的兼容实现后重测；当前不能宣称搜索已打通。
  OpenCLI 上游 issue #2720、#2771 报告相同的 Reddit 网络安全拦截；前者在其环境中发现
  `old.reddit.com` 一度可用，后者报告 old.reddit 列表接口同样被拦截。本站在同一已登录 Edge
  会话实测 old.reddit：`/search.json`、`/hot.json`、`/by_id/...json` 均返回 HTML 403，
  `/r/popular.json` 返回 JSON 200。换域名在当前环境无法解决搜索。
- 原 8091 的 Java 启动进程仍未配置 OpenCLI 需要的 HTTP(S) 代理；在它上面调用 V2EX
  仍可能超时。备用 8092 的真实 Agent 调用已经通过，迁回原端口时应按同样环境启动并复核。
  同一带代理进程中也出现过一次超时，外部请求稳定性尚不能保证。
- 4B 独立宿主 `twitter` CLI 在上述 Run 中请求 X 时连接超时；本机 Edge 已连接不代表该 CLI 能复用其登录态。
  对已知的 X 站点使用 4C `browser` 时应直接查询 `twitter --help` / `twitter search --help`，
  避免先输出全量 `browser list`。此次只调整工具说明，未改写固定 OpenCLI 命令端或 4B 第三方客户端。
- 小红书 `feed` 已可读，但 `search` 在已登录状态下仍触发搜索页面登录墙；
  LinkedIn 已确认登录，`search` 因页面英文 `Jobs` 文本缺失失败，`timeline` 返回空结果，
  `profile-read` 被预导航拒绝。雪球 `stock` 可读，`search AAPL` 的浏览器内请求失败。
  这些命令需对照固定版 OpenCLI 和当前页面行为继续验证，暂不宣称搜索可用。
- Kernel 私域来源须在其云端浏览器单独登录。当前按 master 默认使用 `agent` Profile 和
  `profile-save-changes: false`，在普通会话中的登录不会自动写回 Profile 模板；
  用户研究 Kernel 后再决定是否初始化持久登录模板并验收云端 X 搜索。

## 执行中发现但不属于本阶段的问题

- 本地 master 副本没有 `adapter-host/` 与 `browser-extension/`，但 GitHub 已公开这两个目录。
  生成目录仍不能作为站点运行证据；实际站点能力须以后续安装实物为准。
- 固定 owner 只适用于本机单用户；正式账号与多人部署的身份归属由用户计划的后续阶段开发。
- 前端全量 lint 被图片工作台中既有未使用参数和 Hook 依赖警告挡住；4C 新文件没有 lint 报错。
- 4B 宿主 X/Reddit CLI 的第三方稳定性问题独立保留；4C 的 X 命令已实测成功，Reddit 搜索仍受上游站点接口 403 影响，不能宣称 4C 完全替代 4B。

## 已修复且不再挂账的中间故障

- Relay 测试夹具构造器的 `null` 类型歧义已修正；定向测试通过。
- 本站 ToolRunner 会在执行前记日志/写 Ledger；现已在入账前脱敏浏览器敏感命令参数。
- 已纠正“线上缺少定制 OpenCLI/扩展源码”这一调查错误，并修正本站配对消息和扩展弹窗认领路径。
- 之前本机缺少 `spring-boot-starter-websocket:3.4.3` 导致离线构建止于依赖解析；联网补齐依赖后，
  Java 多模块编译及 4C 定向测试均通过，不再作为待办。
- 首次查询测试 Run 的历史 API 时未保留文件会话令牌，返回 `FILE_SESSION_FORBIDDEN`；
  第二次在同一流程中携带令牌后回放成功。这是访问控制按预期生效，不是回放故障。

## 用户后续配置步骤

1. 本机 Edge 已加载本站 `.local-opencli/browser-extension/` 且配对成功。换机器或浏览器配置文件时再按
   `docs/opencli-4c-local-runtime-setup.md` 加载定制扩展；不要混装官方 npm OpenCLI/官方扩展。
2. 本机开发配置已启用 OpenCLI 和 Browser Relay，并用 `node` 指向定制 `dist/src/main.js`。
   如换开发机，可用 `AI_AGENT_OPENCLI_ENTRY` 覆盖默认路径。跨容器时需另配
   `AI_AGENT_OPENCLI_RELAY_URL` 指向命令端可达的内部 RPC，且必须设置 `ADAPTER_HOST_SECRET`。
3. Kernel 链已在本机启用：后续配置审计已将 Key 与开关移至 Git 忽略的
   `ai-agent-station-study-app/config/application.local.yml`，Java `dev` 配置从仓库根目录或模块目录
   启动时读取自己的本机文件。`agent` Profile 属于 Kernel 云端 Project，已在 Key 所属 Project 中创建；
   本项目 `reactor.agent-browser.profile-name` 只引用其名称。换数据库时执行建表脚本；
   换机器时用本地私密配置或环境变量提供 Key 与启用开关。
4. 本机 Relay 与 Kernel 代表性链路均已真实验收，当前无需用户再安装或配置。
   Reddit 搜索/热门的 403 已按用户确认的已知来源缺口记录；用户以后要验收 Kernel 私域登录时，
   须在云端浏览器单独登录。其他平台的可用命令和限制见来源盘点；正式多人部署仍需后续身份阶段。
