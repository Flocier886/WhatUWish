# 4C 本机 OpenCLI Relay 运行时配置

本站 Java Relay 对接 cute-agent 公开的定制 OpenCLI 运行时，不对接官方 npm 包的本地 daemon 模式。
核对来源为 [OWWZO/cute-agent](https://github.com/OWWZO/cute-agent) `master` 提交
`e4a51869736ff2073678aa705ec7f20a61478342`：`adapter-host/package.json` 标记 OpenCLI 1.8.8，
`browser-extension/manifest.json` 标记扩展 1.0.24。安装前按该提交核对源码；不要混用另一版本的命令端和扩展。

## 用户配置步骤

1. 当前开发机已将上述提交的 `adapter-host/` 和 `browser-extension/` 源码放入项目的 `.local-opencli/`，
   并构建完成。机器需有 Node.js 20.18.1 或更新版本。若重新构建，分别在两个目录执行
   `npm ci --ignore-scripts`、`npm run build`。命令端入口为 `.local-opencli/adapter-host/dist/src/main.js`；
   扩展按其 README 在 Chrome/Edge 扩展管理页启用开发者模式，然后“加载已解压的扩展程序”，选择构建后的 `browser-extension/`。
   不要另装官方 `@jackwener/opencli` 或官方 Chrome 商店扩展来替代这两个目录。
2. 当前开发机的 `ai-agent-station-study-app/src/main/resources/application-dev.yml` 已设置本机链。
   此文件在本站 Git 中受跟踪，配置不含新密钥。Windows 让 Java 直接执行 `node`，将脚本路径作为固定 argv，
   避免依赖全局 `opencli.cmd` 的 PATH；在其他开发机可用 `AI_AGENT_OPENCLI_ENTRY` 覆盖默认路径：

   ```yaml
   reactor:
     opencli:
       enabled: true
       command: node
       prefix-args:
         - ${AI_AGENT_OPENCLI_ENTRY:D:/JavaStudy/ai-agent-station-study/.local-opencli/adapter-host/dist/src/main.js}
     browser-relay:
       enabled: true
   ```

   `node` 必须在启动 Java 服务的进程 PATH 中。默认内部 RPC 地址由 Java 服务实际端口生成；
   跨容器或非本机部署时，另设 `AI_AGENT_OPENCLI_RELAY_URL` 为命令端可访问的
   `http://<backend-host>:<backend-port>/internal/browser/rpc`，并设置相同 Java 进程可读取的
   `ADAPTER_HOST_SECRET`；Java 内部 RPC 对非 loopback 请求要求该密钥。同机 loopback 访问时密钥可选。
3. 启动本站 Java 和前端，打开工作台后点击“连接浏览器”。扩展会接收页面配对消息并连接 Java WebSocket Relay。
   也可在扩展弹窗填入页面展示的六位配对码；此时扩展弹窗的 API 地址要设置为 **Java 后端的 HTTP 地址**，
   本地前端开发服务器地址通常不同。扩展弹窗使用 `/api/agent/browser/claim`，本站保留
   `/api/v1/browser/claim` 并提供兼容入口。
4. 配对成功后，先核对定制命令端的 `--version`、`list` 和目标站点的 `--help`，
   再测试读取、Agent observation、Live/Replay。站点登录依赖当前 Chrome/Edge 配置文件中的实际登录状态。
   Kernel 远端浏览器是独立的可选链；本机 Relay 不需要 `KERNEL_API_KEY`。

V2EX `hot` 在固定 OpenCLI 中由 Node 直接请求公开 API。当前 Windows 网络下，Java 启动进程需提供
`HTTP_PROXY`、`HTTPS_PROXY`，并让 `NO_PROXY` 包含 `127.0.0.1,localhost,::1`；这样
OpenCLI 子进程既能访问 V2EX，又能直连本机 Relay。只在 PowerShell 测试窗口设置变量不会改变
已经运行的 Java 进程；设置启动环境后须重启后端并重新检查扩展连接。带代理的备用后端上，
`agent_browser` 和本机 `browser` 的真实 Agent V2EX 调用已成功；原 8091 启动进程仍需配置。
本站与 master 的配对 token 都仅存内存，后端重启后扩展旧 token 失效，需要重新配对；
扩展自动重连机制无法跨过这次 token 失效。详情见 4C 交接。

Kernel 的 `enabled` 与 API Key 位于 Java 自己被 Git 忽略的
`ai-agent-station-study-app/config/application.local.yml` 的 `reactor.agent-browser` 段；
Java `dev` 配置从仓库根目录或模块目录启动时均会读取它。Kernel 云端浏览器不继承 Edge Cookie。需认证的站点要在 Kernel 实时画面中另行登录；当前使用的
`agent` Profile 配置 `profile-save-changes: false`，普通会话的登录不会自动保存为 Profile 模板。
master 的做法是需要持久登录时用一次性 browser 以 `save_changes: true` 初始化 Profile 并完成登录，
结束该 browser 保存后，正式服务继续使用 `save_changes: false`。本阶段尚未执行云端私域登录。

本机 Relay 的命令方向为 Agent → Java `browser` 工具 → 定制 OpenCLI → Java 内部 RPC →
WebSocket Relay → 已配对扩展 → 浏览器，结果沿原路返回。仅完成构建与配对不代表所有站点命令已验收。
