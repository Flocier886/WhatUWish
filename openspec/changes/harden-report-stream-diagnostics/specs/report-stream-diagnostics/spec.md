## ADDED Requirements

### Requirement: Report 上游流响应必须被完整校验
Report Rich Tool SHALL 在读取 OpenAI-compatible SSE 帧前验证 JSON 根对象、`choices` 列表、非空 choice 的对象类型、`delta` 的对象类型及正文类型。任何不符合合同的帧 MUST 收敛为 `report_llm_response_invalid`，不得以未捕获异常穿透至通用内部错误。

#### Scenario: choice 不是对象
- **WHEN** 上游 HTTP 200 的 SSE 帧包含列表形式的 `choices`，但首个 choice 不是 JSON 对象
- **THEN** Report 必须返回 `report_llm_response_invalid`，且不得创建输出 Artifact

#### Scenario: delta 不是对象
- **WHEN** 上游 HTTP 200 的 SSE 帧中 choice 的 `delta` 不是 JSON 对象
- **THEN** Report 必须返回 `report_llm_response_invalid`，且不得向前端发送原始上游帧

#### Scenario: 空流没有正文
- **WHEN** 上游 SSE 在完成标记前后均未提供正文内容
- **THEN** Report 必须返回 `report_llm_response_invalid`，而不是标记报告生成成功

### Requirement: Report 失败必须留下安全的服务端诊断
Report Rich Tool SHALL 在服务端日志记录 Report 失败的关联执行 ID、稳定错误码和未知异常 traceback。日志 MUST NOT 包含模型密钥、完整 Prompt、Artifact storage locator、输入文件正文、上游响应正文或请求 payload。

#### Scenario: 已分类的模型响应异常
- **WHEN** Report LLM client 返回 `report_llm_response_invalid`
- **THEN** Python 服务日志必须记录执行 ID 和该错误码，Live SSE 与 ReportResult 仍只发送安全错误码和安全摘要

#### Scenario: 未知 Report 内部异常
- **WHEN** Report service 内部出现非 `ToolExecutionError` 异常
- **THEN** Python 服务日志必须记录该异常 traceback 与执行 ID，同时外部合同仍返回 `report_internal_error` 和固定安全文案
