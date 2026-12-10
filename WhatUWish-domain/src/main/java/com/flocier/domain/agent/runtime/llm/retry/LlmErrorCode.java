package com.flocier.domain.agent.runtime.llm.retry;

/**
 * LLM 调用失败的稳定错误码。
 *
 * <p>调用方、账本与前端只依赖这些枚举值判断语义，不再解析上游网关返回的英文原文或堆栈。
 * {@code LLM_TIMEOUT} 沿用既有 {@code LlmTimeoutException.ERROR_CODE}，保持错误合同不变。</p>
 */
public enum LlmErrorCode {

    /** 超时（连接/读取/整体）。 */
    LLM_TIMEOUT("LLM_TIMEOUT"),
    /** 被限流（429 / rate limit）。 */
    LLM_RATE_LIMITED("LLM_RATE_LIMITED"),
    /** 上游 5xx 或过载。 */
    LLM_SERVER_ERROR("LLM_SERVER_ERROR"),
    /** 连接被重置、网络中断、TLS 握手中断。 */
    LLM_CONNECTION_FAILED("LLM_CONNECTION_FAILED"),
    /** 证书校验失败等不可通过重试恢复的 TLS 配置问题。 */
    LLM_TLS_ERROR("LLM_TLS_ERROR"),
    /** 上下文窗口超限。 */
    LLM_CONTEXT_EXCEEDED("LLM_CONTEXT_EXCEEDED"),
    /** 请求本身非法（400/422 等）。 */
    LLM_INVALID_REQUEST("LLM_INVALID_REQUEST"),
    /** 鉴权失败（401/403）。 */
    LLM_AUTH_FAILED("LLM_AUTH_FAILED"),
    /** 模型不存在或不可用。 */
    LLM_MODEL_NOT_FOUND("LLM_MODEL_NOT_FOUND"),
    /** 请求被取消。 */
    LLM_CANCELLED("LLM_CANCELLED"),
    /** 无法归因的请求失败。 */
    LLM_REQUEST_FAILED("LLM_REQUEST_FAILED");

    private final String code;

    LlmErrorCode(String code) {
        this.code = code;
    }

    public String code() {
        return code;
    }

    @Override
    public String toString() {
        return code;
    }
}
