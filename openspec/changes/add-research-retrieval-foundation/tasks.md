## 1. 契约与配置

- [x] 1.1 审核 Python Tool Runtime 的请求、响应、Registry 和 observation helper，确定 `web_search` / `web_fetch` 的稳定输入、结构化输出、错误码与长度预算。
- [x] 1.2 定义 Python 搜索 Provider 的环境配置、错误码和部署说明；明确 Provider 凭证不得进入 Java 配置、日志、ledger 预览或 Tool observation。
- [x] 1.3 更新 Java 开发/测试工具配置，声明 `web_search` 参数 schema 并使其可由研究运行配置启用；验证名称、endpoint 与 Python Registry 一致。

## 2. Python 真实搜索能力

- [x] 2.1 新增内部 `SearchProvider` / `SearchHit` 抽象和 HTTP JSON Provider Adapter，隔离上游请求与响应字段映射。
- [x] 2.2 将 `web_search` 占位实现替换为真实 Provider 调用，归一化标题、规范 URL、域名、摘要、Provider、排序和可选发布时间。
- [x] 2.3 生成预算化 `llmObservation` 与稳定 `structured`，移除 `placeholder=true` 及伪造搜索 URL；未配置、认证失败、限流、超时和格式异常必须返回稳定失败语义。
- [x] 2.4 为 Provider Adapter、结果归一化、观察文本预算和失败语义补 Python 单元测试，使用 HTTP mock，不依赖外网。

## 3. Python 安全抓取能力

- [x] 3.1 为 URL 解析、主机 DNS 解析和 IP 分类建立可测试的安全校验模块，拒绝非 HTTP(S)、空/无效主机、localhost、私网、链路本地、保留和其他非公网目标。
- [x] 3.2 重构 `web_fetch` 请求流程，使初始 URL 与每次重定向目标均经过安全校验，并使用连接/读取/总超时和流式大小上限。
- [x] 3.3 增加 MIME 白名单、正文长度预算、标题/最终 URL/提取元数据与截断语义；不默认将抓取正文保存为 artifact。
- [x] 3.4 为受限 URL、重定向 SSRF、DNS 失败、过大响应、非文本 MIME、超时和正常 HTML/Markdown/文本提取补 Python 测试。

## 4. Java/Python 联调与回归

- [x] 4.1 更新 Python Runtime 注册、工具说明和 README，明确真实搜索需要的环境配置与安全抓取限制。
- [x] 4.2 扩展 Java/Python 直连或集成测试，验证 `web_search` 成功结果、Provider 未配置失败和 `web_fetch` 受控失败仍能形成可读 ReAct observation。
- [ ] 4.3 在本地配置真实 Provider 后执行一次手工验收：搜索真实主题、抓取可公开访问的文本网页，确认无占位结果、无凭证泄漏且输出符合预算。
- [ ] 4.4 执行受影响 Python 测试、Java 目标模块测试编译/测试与 `git diff --check`，记录不能在当前环境执行的真实 Provider 验证前提。

## 验证记录

- 2026-07-28：`python -m pytest app/tests` 通过，46 项测试均使用 HTTP MockTransport 或假的 DNS resolver，不访问外网。
- 2026-07-28：`mvn -s codex-maven-settings.xml -pl ai-agent-station-study-app '-Dmaven.test.skip=true' compile` 通过。
- 2026-07-28：`ToolRunnerTest` 的 Maven 测试编译被既有 `ExecutionLedgerReadAndReplayTest` 阻塞；后者引用当前代码树中不存在的 `ArtifactReplayEntry`、`CompletedReplayEntry` 与 `ToolReplayEntry`。该问题不由本变更引入，未修改 ledger/replay 代码绕过。
- 4.3 仍需在部署环境显式注入 `WEB_SEARCH_PROVIDER`、`WEB_SEARCH_API_BASE` 和 `WEB_SEARCH_API_KEY` 后进行真实 Provider 手工验收；当前环境未提供该凭证，离线测试不得使用外网替代。
