## 1. Report 流协议收口

- [x] 1.1 为 Report OpenAI-compatible SSE 解析补齐根对象、choice 与 delta 的显式类型校验，并将协议异常统一收敛为 `report_llm_response_invalid`。
- [x] 1.2 在 Report service 增加仅服务端可见的脱敏失败日志，保留 execution ID、错误码和未知异常 traceback，不改变对外错误合同。

## 2. 定向验证

- [x] 2.1 为非对象 choice、非对象 delta、非法 JSON 根与空流添加离线回归，并验证不会输出敏感请求内容。
- [x] 2.2 使用既有 Python 环境运行 Report 定向测试与 OpenSpec strict 校验；记录本次历史故障的已知事实和需要用户真实复测的边界。
