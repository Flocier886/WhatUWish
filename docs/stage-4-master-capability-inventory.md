# 第 4 阶段 master 能力覆盖审计起点

记录日期：2026-11-05。适用范围：4A 公域搜索、4B X/Reddit 宿主 CLI、4C OpenCLI 浏览器与其他平台来源、4D E2B 可视桌面和人工接管。本文件是启动各小阶段前的源码盘点，不代表各站点已经实施或验收；每一阶段以独立 OpenSpec、专题交接和真实运行证据更新状态。总体顺序见 `docs/user-material-workflow-master-alignment-roadmap.md` 第 0 节。

## 当前证据与缺口

| 能力或来源 | master 本地副本可核对的证据 | 本项目当前状态 / 拟实施阶段 |
| --- | --- | --- |
| 公域 Web Search、Fetch、DeepSearch | Java `WebSearchTool`、`WebFetchTool`、Python 搜索/研究链 | 4A 已实施；真实 Provider 范围及未完成条件见 `docs/public-search-4a-handoff.md`。 |
| 宿主平台 CLI | `HostCliTool`、`CliExecutionPort`、`HostProcessCliAdapter`，默认白名单 `twitter`、`rdt` | 4B 已接入执行链、工作区、Ledger/observation，并在本机完成 Agent Live/Replay 验证；部署条件见 `docs/host-cli-platform-search-4b-handoff.md`。 |
| X / Twitter | master 依赖外部 `twitter-cli`；`host_cli` 返回原始 CLI 输出，没有将帖子规范化为来源的现成层 | 4B 本机固定上游提交构建的 `0.8.6` 搜索与读取已验证；PyPI `0.8.5` 搜索 404，Linux 部署未验。 |
| Reddit | master 依赖外部 `rdt-cli`；`host_cli` 返回原始 CLI 输出 | 4B 本机未合并 PR 构建的 `0.4.2` 搜索与读取已验证；PyPI `0.4.1` 搜索 403，Linux 部署未验。 |
| Hacker News | README 与 OpenCLI 生成目录有故事、搜索等命令描述；当前本地副本缺执行内核。master 的 `BrowserTool` 装配还要求在线 Relay，另有独立的 `AgentBrowserTool` 云端路径 | 本站未接入；4C 获取匹配 OpenCLI 与可用的浏览器运行通道后，按实际命令验代表性公开故事/搜索/评论；缺内核时明确未闭环。 |
| RSS | README 列为来源；本次未找到独立运行入口 | 本站未接入；4C 核对 master 实现或外部适配器，再决定对应入口与代表性验证；不能预设新 RSS 工具。 |
| GitHub | README 提到 Issue、PR、Release；生成目录可见 `github-trending`，不能由此推断完整 GitHub 能力 | 本站未接入；4C 核对 master 实际可用的趋势或其他 GitHub 命令，不以 README 目标代替实现。 |
| Stack Exchange、V2EX | README 列为来源；生成目录可见 `stackoverflow`，未见可据以认定整个 Stack Exchange 或 V2EX 已可运行的本地内核 | 本站未接入；4C 分站核对 master 实际命令和访问条件，不能将 Stack Overflow 直接等同整个 Stack Exchange。 |
| 用户本机浏览器 Relay | Java `BrowserTool`、Browser Relay WebSocket/配对入口，前端连接控件；本地缺被忽略的 `browser-extension/` 和 `adapter-host/` | 本站未接入；4C 补匹配内核/扩展、用户身份、连接状态与真实往返。 |
| AgentBrowser 云端浏览器 | Java `AgentBrowserTool`、Kernel 服务配置与前端入口，依赖外部服务凭据和出站连接 | 本站未接入；4C 核对与本机 Relay 的用途，按实际需求和配置真实验收。 |
| YouTube、B 站 | README 和 OpenCLI 生成目录有站点命令描述；本地缺执行内核 | 本站未接入；4C 按视频搜索、详情、字幕/评论逐项验证。 |
| 小红书、微博、雪球、Telegram | README 列为来源；雪球有 OpenCLI 调用示例，不能由文案或示例证明命令可运行 | 本站未接入；4C 逐站核对可获取源码、命令、账号及网络条件，完成真实只读闭环或明确缺口。 |
| LinkedIn | README 来源表与 OpenCLI 生成目录列出；本地缺执行内核 | 本站未接入；4C 核对公开资料/企业信息命令及站点访问条件。 |
| E2B 可视桌面 | master E2B 桌面模板、`desktop_session/open|close`、`RequestDesktopControlTool`、Java 暂停/恢复及前端桌面卡片 | 本站 3A 仅验证代码执行，获取沙箱时 `require_desktop=False`；4D 需构建桌面模板并完成用户接管和 Agent 恢复闭环。 |

master README 还展示更多媒体和 OpenCLI 生成目录中的站点。目录是候选清单，不是“全部站点都已可运行”的证据；4B 已核对独立宿主 CLI，4C 仍须核对 OpenCLI/浏览器及其余来源，不以表中没有列出为由自动排除。X/Reddit 的本机真实命令证据见 4B 交接；OpenCLI 尚无本站真实命令与新增站点登录态验证。

## 每个来源的验收字段

逐站记录：master 对应版本和源码/外部包、本站工具发现、实际可运行的命令、是否需要登录或 API Key、网络/代理、CLI 原始输出及失败状态、模型实际可见 observation、Ledger/Live/Replay。按 master 该站点确实提供的能力选代表性命令验证；没有的命令不因本表增设统一工作流或统一来源对象。若依赖外部实现无法取得，应保留缺口、可用替代方案和需要用户提供的条件，不以空壳入口结束阶段。

## 第 4 阶段以外的关键 master 能力

本轮从 master 工具工厂与 README 还核对到文档/幻灯片/Excel/图表/模板、Canvas/GenUI、同步和后台子 Agent、Task/Plan Mode、AskUserQuestion、工具按需发现等主要能力。文档与画布列入第 5 阶段；协作、控制和按需发现列入第 6 阶段，届时仍须核对本项目现状，不能凭旧版“其他工具后续评估”一句话默认延期。MRAG、NL2SQL 等是否暂缓按用户认可的价值与依赖另行记录。第 4 阶段结束前应把这一跨阶段清单补成完整的 master 对照表，作为宣称“绝大多数重要功能对齐”的前提。
