# 4C 源码与外部运行时盘点

记录日期：2026-11-06。目标副本：`D:/JavaStudy/ai-agent-master-02/ai-agent-master`。

## 可直接参考或搬用

- Java：`BrowserTool`、`AgentBrowserTool`、`OpenCliArgv`、`BrowserRelayApplicationService`、Relay model/policy/Port/Socket Adapter、WebSocket/配对/内部 RPC Controller、Kernel 会话 Adapter 与数据库映射。
- 前端：`BrowserRelayChip`、`AgentBrowserChip` 及两个 API service；本项目需接 `TaskComposer` 和既有 Runtime Event/Artifact 投影。
- 配置：OpenCLI 命令及 JSON 参数、Relay 配对 TTL/内部密钥、Kernel API Key/Profile/浏览器过期设置。master 生产配置的 OpenCLI 目标版本是 1.8.8。

## 公开源码及待验

- 本地 master 副本的 `.gitignore` 忽略根目录 `adapter-host/`、`browser-extension/`，两目录均不存在；此前据此误判线上源码缺失。cute-agent GitHub `master` 提交 `e4a51869736ff2073678aa705ec7f20a61478342` 已公开 [adapter-host](https://github.com/OWWZO/cute-agent/tree/e4a51869736ff2073678aa705ec7f20a61478342/adapter-host) 和 [browser-extension](https://github.com/OWWZO/cute-agent/tree/e4a51869736ff2073678aa705ec7f20a61478342/browser-extension)。前者为 OpenCLI 1.8.8 的项目定制命令端，增加 `OPENCLI_RELAY_*` 到 Java 内部 RPC 的转发；后者为 OpenCLI 扩展 fork，改为连接项目 WebSocket Relay。官方 npm 包和官方扩展不能直接替代这套本机 Relay 运行时。
- 本站网页配对消息已对齐公开扩展的 `cute`/`cute-extension`，Java 保留本站 `/api/v1/browser/claim` 并兼容公开扩展弹窗的 `/api/agent/browser/claim`。2026-11-10 已把固定提交的两个目录下载至本站 Git 忽略的 `.local-opencli/` 并构建；定制命令端返回 `1.8.8`，`list`、Reddit `--help` 可运行。Edge 扩展已加载和配对，代表性命令及本站 Agent 链见下表和 4C 交接。配置步骤见 `docs/opencli-4c-local-runtime-setup.md`。
- 固定版本构建后的 `cli-manifest.json` 含 1366 条命令；可确认 Hacker News、GitHub Trending、Stack Overflow、Reddit、X、YouTube、B 站、小红书、微博、LinkedIn、V2EX 和雪球的命令入口。RSS 与 Telegram 未查到同名站点入口。命令存在只说明可由 CLI 解析，不等于浏览器中已验证可用。
- 4B `twitter`/`rdt` 是独立宿主 CLI；即使 OpenCLI 目录中有 Reddit，也不能在未实测时宣布 4C 完全替代 4B。
- master 以已登录用户 `userId` 绑定浏览器。本站当前无账号系统，本阶段使用后端固定单用户 owner；这只适合本机开发，公开多人部署前必须替换为正式身份。

## 重点平台核对矩阵

以下入口已对照固定版本 `adapter-host/cli-manifest.json`，并按当前浏览器登录和网络条件抽样执行。
已有读取结果只代表所列命令，未列出的登录态分支与 Agent 往返仍待验证。本站工具直接把 `args` 交给这份定制 OpenCLI。

| 平台 | master 可见入口与候选命令 | 外部条件与当前结论 |
| --- | --- | --- |
| Hacker News | `hackernews` 9 条命令，如 `ask/best/jobs` | `best --limit 2` 返回帖子，`read 50424581 --limit 2` 返回正文和评论；其余命令待测 |
| GitHub Trending | `github-trending` 1 条 `repos` 命令 | 本轮 `repos --limit 2` 返回真实榜单；先前 `fetch failed` 未稳定复现，不等于完整 GitHub 私域搜索 |
| Stack Overflow / Stack Exchange | `stackoverflow` 8 条命令，如 `bounties/hot/search` | `search python --limit 2` 返回问题，`read 231767` 返回正文；其他 Stack Exchange 站点未确认 |
| Reddit | `reddit` 21 条命令，如 `search/hot/read/comment` | 已登录 Edge 中 `whoami`、`popular --limit 3`、`read 1xs92yt --limit 2` 成功；`search`/`hot`/`frontpage` 请求 `.json` 返回 HTTP 403、HTML，固定适配器解析失败。与 4B `rdt` 独立 |
| X | `twitter` 46 条命令 | 已登录的 Edge 中 `search OpenAI --limit 3`、`tweets OpenAI --limit 2` 成功；本站 ReAct `browser` 搜索及 Live/Replay 成功。其余命令待测 |
| YouTube | `youtube` 16 条命令 | `search OpenAI --limit 3` 返回视频，`video FNTz0CdqL6g` 返回详情；首次视频预导航被拒后，经通用浏览器打开同一 URL 再试成功。本站 Agent Run `cdfc65aa-1082-432f-9c0e-91ba66f54294` 的 observation 与最终回答包含真实搜索结果；登录态命令待测 |
| B 站 | `bilibili` 22 条命令 | `hot --limit 3` 与 `search OpenAI --limit 2` 返回视频，`video BV1Z9WA6KEWc` 返回详情；个性化/写入分支待测 |
| 小红书 | `xiaohongshu` 25 条命令 | 用户在 Edge 登录后，`whoami` 返回 `logged_in=true`，`feed --limit 2` 返回真实笔记；`search 人工智能 --limit 2` 仍报搜索页登录墙，固定适配器检查页面文案和 `#login-btn`，搜索能力未验收 |
| 微博 | `weibo` 13 条命令 | `hot --limit 3` 返回热搜，Edge 登录后 `search OpenAI --limit 2` 返回真实帖子；先前 `NOT_FOUND` 已不再复现 |
| LinkedIn | `linkedin` 25 条命令 | Edge 登录后 `whoami` 返回 `logged_in=true`；`search software engineer` 找不到页面英文 `Jobs`，`timeline` 返回空结果，`profile-read`、`jobs-preferences` 在适配器预导航根域时 `Navigation rejected`。通用浏览器可打开根域/Feed，内容读取和搜索尚未验收 |
| V2EX、雪球 | `v2ex` 13 条、`xueqiu` 14 条命令 | V2EX `hot --limit 2` 在给 Node 命令端传入本机 HTTP(S) 代理后返回真实主题；原 8091 Agent Run `a6d55fb1-fed1-40c6-b25a-6e0b8d161647` 未带代理而超时。备用 8092 Java 进程带相同代理，首次本机 `browser` Run `8b3cf29c-7e68-431b-89fb-4d30693ba505` 仍超时；随后同进程的 `agent_browser` Run `7358ccd3-bf93-4705-9756-816feec274a7` 和隔离 Edge 扩展的本机 `browser` Run `e94470a7-0e05-4096-84fc-ba1e737708a4` 均返回两个主题，Agent 最终回答包含真实标题。可用但存在短暂网络波动。雪球 `hot-stock`、`stock NVDA` 成功；`search AAPL` 在浏览器内调用 `stock/search.json` 时 `fetch failed`，搜索未验收 |
| RSS、Telegram | 固定版本 manifest 中无同名站点入口 | 当前版本没有确认可用的同名命令 |

本站跨来源 Agent Run `9ab187ec-b332-4539-9f51-067602ab1459` 在 10 步预算下自主读取
Hacker News 和 X 的原文链接。X 首次请求超时，Agent 调整查询后重试成功；6 步的前次运行
只完成 Hacker News。前端及 Java 开发默认步数已与 master 基础 Agent 对齐为 10。
这验证了 Agent 可自行选择命令并用观察结果回答，不代表全部站点命令稳定可用。

本阶段没有复制 UI 生成目录作为本站工具定义。OpenCLI 的站点命令由外部版本提供；
已成功的命令和失败状态分别如上；平台整体能力仍需按实际登录与网络条件继续验收。

2026-11-10 再核对：本站固定运行时的 `reddit/search.js`、`xiaohongshu/search.js`、
`linkedin/search.js`、`xueqiu/search.js`、`v2ex/hot.js` 与 cute-agent 提交
`e4a51869736ff2073678aa705ec7f20a61478342` 的同路径内容逐字相同。
这些命令的失败不是本站改写了站点适配器；master 在不同网络、登录或浏览器版本下的
实际成功率仍需另行实测，不能由源码相同反推稳定性。

2026-11-10 补充：固定 cute-agent `master` 的 Reddit `search.js` 仍直接解析 `/search.json`。
OpenCLI 上游较新 `main` 已将 Reddit 读取迁到共享 `api.js`，能够识别 403 HTML 的网络安全拦截；
其 `search.js` 还依赖 `web-search.js` 的网页结果排序与按 ID 补全，不能直接单文件替换固定运行时。
在已登录 Edge 会话中，网页搜索 `/search/?q=OpenAI&type=posts` 返回 HTML 200，
但 `/search.json`、`/hot.json` 与新版补全依赖的 `/by_id/...json` 均返回 HTML 403。
Reddit `popular` 与 `read` 成功说明站点并非整体不可用；当前网络下单纯升级新版搜索适配器
也不能解决结果补全，需等待站点/网络条件恢复或上游支持不依赖被拦截接口的路径。
OpenCLI 上游 [#2720](https://github.com/jackwener/opencli/issues/2720) 与
[#2771](https://github.com/jackwener/opencli/issues/2771) 分别报告搜索/补全与 subreddit 列表
遭 Reddit 网络安全页拦截。前者在报告者会话中用 `old.reddit.com` 取到 JSON，后者在另一会话中
old.reddit 列表也返回 403；这是外部端点行为差异，不能归因于本站 Relay 或凭空认定换域名必然修复。
本站已登录 Edge 的 `old.reddit.com` 实测：搜索、热门和 `/by_id` 均为 HTML 403，
`/r/popular.json` 为 JSON 200；当前不能将上游个例的 old.reddit 路径直接搬作可靠修复。
用户已接受 Reddit 搜索/热门作为当前来源缺口，不阻塞 4C；`popular`、`read` 仍有可用结果。
