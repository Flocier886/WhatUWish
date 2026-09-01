## Why

Report Rich Tool 在上游返回 HTTP 200 后，若流式响应的 `choices`、首项或 `delta` 不符合当前解析器的对象形态，会由未捕获的 `AttributeError` 穿透到最外层，并被收敛为没有诊断价值的 `report_internal_error`。本次真实运行正是这一链路：输入材料已解析、请求约 97 秒后收到 200，却无法得知本地究竟拒绝了哪种响应。

需要把上游流协议异常稳定归类、保留仅限服务端的异常栈，并避免让一次可预期的兼容性问题伪装成内部未知故障。

## What Changes

- 加固 Report OpenAI-compatible 流式响应解析，对响应根、`choices`、首个 choice 与 `delta` 做完整类型校验。
- 将非标准但可识别的上游流帧统一收敛为 `report_llm_response_invalid`，不再泄漏为 `report_internal_error`。
- 在 Python 服务端记录脱敏的异常类型与 traceback；Live SSE、Java Runtime、前端和 Agent observation 继续只接收既有受控错误码与安全文案。
- 增加离线回归，覆盖非对象 response、非对象 choice、非对象 delta、空流和预期错误日志路径。

## Capabilities

### New Capabilities

- `report-stream-diagnostics`: Report Rich Tool 对上游流式模型响应进行稳定校验、受控失败分类与服务端诊断记录。

### Modified Capabilities

- 无。

## Impact

- 影响 `ai-agent-station-study-tools-python/app/report/llm_client.py`、`service.py` 及其定向测试。
- 不修改 Java Report Tool 的私有 SSE 合同、Artifact 授权与交付语义，也不修改当前图片工作台未提交改动。
- 不新增依赖、不执行 Maven/npm/pip 安装，不向用户端或持久化事实写入密钥、Prompt、Artifact locator 或上游响应正文。
