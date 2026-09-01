## Context

Report Rich Tool 的 Python 客户端使用 OpenAI-compatible SSE，并将最终异常转换为稳定的 `ToolExecutionError`。当前解析只校验了 `choices` 为列表和 `delta` 为字典，但直接对 `choices[0]` 调用 `.get()`；当 provider 返回非对象的 choice，或根响应本身不是对象时，会抛出未被该层捕获的 `AttributeError`。`ReportService` 的最外层 `except Exception` 又没有记录异常，最终把原始原因压缩为 `report_internal_error`。

本次真实运行中，Report 在材料解析完成后等待 97.5 秒收到 HTTP 200，随后在 0.31 秒内失败，符合“成功响应抵达后本地解析异常”的表现。当前不具备原始响应日志，不能倒推出该 provider 的具体帧内容；修复必须让下次异常可诊断，同时将该类已知异常归入稳定错误码。

## Goals / Non-Goals

**Goals:**

- 对 Report SSE 的 JSON 根对象、`choices`、choice 首项、`delta` 和正文类型进行显式验证。
- 使所有上游协议形态错误都作为 `report_llm_response_invalid` 返回到既有 Report Rich Tool 合同。
- 只在 Python 服务端日志记录异常类型、执行 ID 和 traceback，保留上游请求、Prompt、Artifact locator、密钥和原始响应不落日志的边界。
- 用 MockTransport 定向覆盖非法 SSE 响应，防止回归。

**Non-Goals:**

- 不改变 Report Prompt、公开 master 核心、Artifact 输入/输出、Java SSE、Runtime Fact 或前端展示合同。
- 不将原始上游响应或 traceback 传递给 Java、Ledger、SSE、Agent observation 或浏览器。
- 不为一次诊断擅自安装依赖、修改模型密钥、改变请求 timeout 或重跑无关 Maven/前端构建。

## Decisions

### 1. 在 LLM client 边界归类，而非由 Service 猜测异常

解析器拥有响应结构的唯一语义，因此它必须在访问字段前完成类型验证，并把 `AttributeError`、`KeyError`、`IndexError`、`TypeError`、`ValueError` 和 JSON 解码异常统一转成 `ToolExecutionError(report_llm_response_invalid)`。

相比在 `ReportService` 用异常类型猜测来源，这能保留准确、可测试的错误分类，也不会把 Artifact 写入、输出清洗等真正内部异常误报为上游协议问题。

### 2. 日志仅保留受控关联字段和 traceback

`ReportService` 对 `ToolExecutionError` 记录 `errorCode`、`executionId` 与安全摘要；对未知异常使用 `logger.exception` 记录相同关联字段和 traceback。日志消息不插入异常 diagnostics、上游响应 body、请求 payload、Prompt、文件内容、storageKey 或 API key。

这比把异常 details 写入 SSE 或 `ReportResult` 更合适，因为前者只服务运行诊断，后者会穿越 Java/前端安全边界。

### 3. 空流维持现有受控语义

上游 HTTP 成功但不提供正文时继续使用 `report_llm_response_invalid`。不将其伪造为成功，也不重试已交付任何正文的流，以避免最终 Artifact 重复拼接。

## Risks / Trade-offs

- [当前历史响应已经不可重放] → 用真实下一次调用确认；本次先补可观察性和结构性修复，不伪造已丢失的 provider 证据。
- [Provider 使用非 OpenAI SSE 事件格式] → 明确返回协议无效，并在服务端日志留下栈信息；后续若确认稳定的新协议，再独立设计兼容分支。
- [日志无意包含敏感对象] → 日志模板只使用 execution ID、错误码、异常类型和固定摘要，禁止格式化 request、response、diagnostics 或 exception message。

## Migration Plan

1. 修改 Python Report client 与 service，补充定向测试。
2. 使用已存在 Python 环境执行 `pytest app/tests/test_report.py -q`，不安装包。
3. 用户重启其 Python 服务后，以 Runtime 的 Report 调用重新验证；若仍失败，终端将给出可定位的异常栈与稳定错误码。
4. 回滚仅需还原本次两个 Python 文件和测试；不涉及数据库、协议版本或数据迁移。

## Open Questions

- 当前 provider 实际返回的具体 SSE frame 已因旧实现未记录而不可得；下一次真实调用将以脱敏日志确认其结构。
