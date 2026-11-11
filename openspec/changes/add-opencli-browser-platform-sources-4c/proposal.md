## Why

4A/4B 已提供公域搜索及宿主 X/Reddit CLI，但本站尚不能像新版 master 一样通过用户浏览器或 Agent 浏览器执行 OpenCLI 站点命令。4C 要补齐这两条浏览器链，并逐站核对平台来源；本轮按本地单用户开发，正式账号体系另行开发。

## What Changes

- 接入 OpenCLI argv 工具、本机浏览器扩展配对与 Relay、可选 Kernel Agent 浏览器会话及前端连接/实时画面入口。
- 复用 master 的工具装配条件、命令参数、敏感输出处理、超时和浏览器视图；按本站 Agent、工作区、Ledger、Artifact、Live/Replay 合同适配。
- 在本地单用户模式提供服务端稳定浏览器归属标识；明确其部署边界，不把会话 ID 当用户 ID。
- 核对 master/OpenCLI 对重要平台的实际命令与依赖，记录已验证能力和外部配置缺口。外部内核、扩展、Kernel 凭据由用户在代码完成后配置并真实验收。

## Capabilities

### New Capabilities

- `opencli-browser-platform-sources-4c`: 本机 Relay、可选 Agent 浏览器、OpenCLI 工具及平台来源的执行与验收合同。

### Modified Capabilities

无。

## Impact

涉及 Java 工具工厂、CLI Port、浏览器 Relay/WebSocket、Kernel 会话服务及持久化、运行事件/Artifact 投影、前端浏览器状态控件和 OpenSpec/交接。外部依赖包括匹配的 OpenCLI 运行时与浏览器扩展；Kernel 为可选远端服务。本轮不引入正式账号系统，也不改变 4B `host_cli`。
