# 调研检索基础设计

## 1. 目标与边界

本阶段只让 Python Tool Runtime 可靠地获得真实候选来源并安全地抽取单个网页正文。它是后续调研编排的输入能力，不承担研究计划、证据归纳、报告写作或用户专属展示。

```text
ReAct / 后续 research_gather_tool
        -> web_search（真实候选来源）
        -> web_fetch（安全正文抽取）
        -> 预算化 observation

后续阶段才会：
        -> 来源筛选
        -> evidence manifest artifact
        -> research report artifact
```

Python 是 Provider 调用、URL 安全校验和正文解析的唯一执行者；Java 继续通过现有 Python Tool Adapter 调用它、保存普通 Tool Invocation 事实并向 ReAct 提供 observation。普通搜索和抓取结果不得被冒充为正式 artifact。

## 2. 真实搜索 Provider

### 2.1 Provider 抽象

Python 侧新增内部 `SearchProvider` 抽象，输入为查询、结果上限和可选语言/地域，输出统一的 `SearchHit` 列表。首版实现一个使用 HTTP JSON API 的生产 Provider，并通过环境变量配置：

```text
WEB_SEARCH_PROVIDER
WEB_SEARCH_API_BASE
WEB_SEARCH_API_KEY
WEB_SEARCH_TIMEOUT_SECONDS
```

Provider 名称、端点和凭证不写入 Java 配置或工具结果。未选择 Provider、缺失 Endpoint/凭证、上游返回不可识别响应、超时或限流时，工具必须返回稳定错误码和可行动的 observation，不得返回当前占位链接。

具体生产 Provider 由部署配置决定；实现必须把 HTTP 请求与响应映射隔离在 Provider Adapter 内，测试使用本地 HTTP 模拟响应，不依赖外网或真实凭证。

### 2.2 统一结果契约

每个命中项至少具有：

```text
title
url                 规范化的 HTTP(S) URL
domain
snippet
provider
rank
publishedAt?        Provider 可用时才返回
```

`structured` 保存完整但受数量预算限制的结果数组；`llmObservation` 仅保留 query、来源数、每条的标题/域名/URL/短摘要和下一步建议。不得把原始 Provider JSON 直接暴露给 LLM、Ledger 预览或前端。

## 3. 安全网页抓取

### 3.1 URL 与网络边界

`web_fetch` 在请求前必须：

1. 解析 URL，只接受 `http` 和 `https` 协议。
2. 拒绝空主机、用户信息、非预期协议和无法解析的主机。
3. DNS 解析目标主机并拒绝 loopback、private、link-local、multicast、unspecified、reserved 等 IP 地址。
4. 对每次 HTTP 重定向的目标 URL 重复执行上述校验，不能只校验初始 URL。
5. 对 DNS 解析失败、被拒绝目标和超时返回区别明确的错误码。

首版不试图绕过企业代理、VPN 或 DNS 策略；部署网络仍应承担外网访问控制。URL 校验仅是 Tool Runtime 的必要防线。

### 3.2 响应预算与正文提取

- 使用流式读取并在达到配置的最大响应字节数时中止，不可先完整下载再判断大小。
- 仅接受 HTML、Markdown 和纯文本等白名单 MIME；拒绝图片、压缩包、Office、可执行文件和未知二进制内容。
- 统一使用连接、读取和总超时；失败响应中说明所属阶段。
- HTML 正文优先抽取可读内容，并保留标题、最终 URL、MIME、内容长度、提取器与截断状态。
- `output`、`llmObservation` 与 `structured.content` 都必须遵守正文长度预算；完整正文不作为默认 artifact 保存。

## 4. Java 配置与运行时边界

Java 开发/测试配置必须声明与 Python Registry 同名、同参数 schema 的 `web_search`，并使研究相关运行配置能够启用它。全局通用 Agent 默认工具集是否启用搜索应通过配置控制；本阶段不将搜索能力硬编码进 Java Agent 或 Controller。

本阶段不增加 Rich Tool Adapter。Java 继续消费现有 Python Tool 标准响应：

```text
output / llmObservation
structured
artifacts
metadata
errorCode / errorMessage
```

Tool 调用失败时，Java 应能把 Python 的稳定错误 observation 传给 ReAct 和现有 ledger，而不是只记录 HTTP 500 或空结果。

## 5. 测试与验收策略

Python 测试覆盖：

- Provider 成功、未配置、认证失败、限流、超时、格式错误。
- 搜索命中字段归一化与 observation 预算。
- 非 HTTP(S)、localhost、IPv4/IPv6 私网、重定向到受限地址、DNS 失败。
- 过大响应、非文本 MIME、超时、HTML/Markdown/文本正文提取。

Java 测试覆盖配置与 Registry 契约一致性，以及 Python Runtime 返回成功、受控失败时的现有调用链兼容性。真实外网搜索仅在本地显式配置 Provider 凭证后作为手工验收，不进入离线 CI。

## 6. 后续衔接

本变更完成后，下一阶段 `research_gather_tool` 可以在 Python 内部复用统一 SearchProvider 与安全 Fetcher，输出研究阶段事件和 `research_evidence_manifest`。本阶段的返回结构不得预设或锁死后续 Rich Tool 的专属前端 JSON。
