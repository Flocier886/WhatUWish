# Quickstart: 验证 Agent 运行控制台前端

本指南用于独立前端工作区完成后的本地验收。当前版本使用前端内置的 `DemoRuntimeDataSource` 提供演示运行数据，不需要启动 Java 服务或数据库。

## 前置条件

- 在仓库根目录执行命令。
- 已安装 Node.js 24.13.0 或与计划依赖兼容的当前 LTS 版本。
- 使用 npm；首次安装依赖需要访问已配置的 npm registry。
- 本版本不需要启动 Java 服务或数据库，演示运行数据由前端提供。

## 启动演示工作台

```powershell
Set-Location frontend
npm install
npm run dev
```

访问 Vite 输出的本地地址。首次页面应显示可用 Agent、任务输入区、session/Run 导航、空的或已选的运行时间线，以及右侧事件详情区域。

## 核心验收场景

1. 选择标记为 ReAct 的可用 Agent，输入非空任务并提交。
2. 验证 Run 先后经过连接/运行和完成状态；时间线出现模型、工具、observation、artifact 和最终结果节点。
3. 展开一个工具节点，确认能看见工具名称、状态与支持下一步判断的 observation，而不是只有“成功”。
4. 展开 artifact 节点，确认只出现名称、类型、摘要、大小和不透明引用；不出现本地文件路径、下载地址或正文。
5. 在 session 历史选择一个成功 Run 和一个失败 Run，确认各自事件不混入当前 Run，失败 Run 有明确错误状态且不显示为完成。
6. 选择一个旧策略 Agent，确认界面保留兼容标识且不把旧式阶段消息伪装为 ReAct 完整事件。

## 自动化验证

```powershell
Set-Location frontend
npm run test -- --run
npm run test:e2e
```

单元与组件测试至少覆盖：事件 `eventId` 去重、sequence 排序、终态保护、非法/不完整事件、空历史、提交校验及移动端导航触发。端到端测试至少覆盖一次演示 Run、一次历史回放、一次失败 Run，以及下列截图视口：

- 桌面：`1440x900`
- 移动：`390x844`

截图验证应确认任务输入、状态、最终结果、时间线、导航和详情没有重叠、横向溢出或被遮挡；移动端 session/history 与事件详情必须可通过可访问 Sheet 打开和关闭。

## 构建验证

```powershell
Set-Location frontend
npm run build
```

构建必须成功，且在源码中不存在对数据库、本地 artifact storage、`storageRef`、`storageKey` 或自然语言日志解析的直接访问。后端 HTTP/SSE gateway 尚未实现时，生产连接配置不得替换默认的 `DemoRuntimeDataSource`。

## 本次实现验证记录

- 2026-07-23：已使用公开 npm 镜像安装依赖，`node_modules` 与锁文件均已生成；常规环境可使用 `npm install` 或 `npm ci`。
- 2026-07-23：`npm run lint` 通过，`npm run build` 通过，Vitest 共 12 个测试文件、17 个测试全部通过。
- 2026-07-23：设置 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指向本机 Chrome 后，`npm run test:e2e` 的 10 个桌面/移动端场景全部通过。系统 Chrome 覆盖时测试会串行执行，避免 Windows 上的并发浏览器启动不稳定。
- 2026-07-23：已检查 Playwright 输出的 `1440x900` 桌面截图和 `390x844` 移动截图。桌面三栏没有重叠或横向溢出；移动端导航 Sheet 可打开，主工作区仍可见且没有被错误遮挡。
- 2026-07-23：人工验收覆盖了 Agent 选择、任务提交、成功/失败 Run、结构化 timeline、tool observation、artifact 安全元信息与成功/失败历史回放。前端未直读数据库或 artifact storage，也没有解析日志文本。
- 后端 HTTP/SSE gateway 尚未实现，当前页面不连接 Java Controller、现有 SSE emitter、ledger/replay 服务或 printer 输出。后续接入必须实现 `contracts/agent-runtime-gateway.md` 定义的受控 `RuntimeDataSource` 适配层，不能替换为前端直连数据库或本地存储。
