package com.flocier.domain.agent.runtime.llm.retry;

/**
 * 一次 LLM 请求失败的结构化分类结果。
 *
 * <p>重试闸门读 {@link #isRetryable()}，备用模型链读 {@link #isFallbackEligible()}，
 * 账本与前端读 {@link #code()}；provider 原文不再向外透出。</p>
 *
 * @param code         稳定错误码
 * @param message      面向日志的说明（不包含上游堆栈）
 * @param reason       归因
 * @param retryable    分类器给出的同模型可重试判定
 * @param retryAfterMs provider 通过 Retry-After 给出的建议等待毫秒数，可为 null
 * @param statusCode   HTTP 状态码，可为 null
 */
public record LlmFailureClassification(
        LlmErrorCode code,
        String message,
        LlmFailureReason reason,
        boolean retryable,
        Long retryAfterMs,
        Integer statusCode) {

    public LlmFailureClassification {
        if (code == null) {
            code = LlmErrorCode.LLM_REQUEST_FAILED;
        }
        if (reason == null) {
            reason = LlmFailureReason.UNKNOWN;
        }
        if (message == null || message.isBlank()) {
            message = "Model request failed.";
        }
    }

    /** 取消永远不重试，哪怕上游把它标成可重试。 */
    public boolean isRetryable() {
        return retryable && reason != LlmFailureReason.CANCELLED;
    }

    public boolean isCancelled() {
        return reason == LlmFailureReason.CANCELLED;
    }

    public boolean hasRetryAfter() {
        return retryAfterMs != null && retryAfterMs >= 0;
    }

    /**
     * 是否值得切到备用模型：取消、请求非法、上下文超限不切换；
     * 鉴权/证书问题虽然重试主模型无意义，但换 provider 可能恢复。
     */
    public boolean isFallbackEligible() {
        if (isCancelled()) {
            return false;
        }
        return switch (reason) {
            case TIMEOUT, RATE_LIMITED, PROVIDER_OVERLOADED, SERVER_ERROR,
                 NETWORK_ERROR, PROXY_ERROR, AUTH_FAILED, TLS_ERROR, MODEL_NOT_FOUND -> true;
            default -> false;
        };
    }

    public static LlmFailureClassification of(LlmErrorCode code,
                                              String message,
                                              LlmFailureReason reason,
                                              boolean retryable) {
        return new LlmFailureClassification(code, message, reason, retryable, null, null);
    }

    public static LlmFailureClassification of(LlmErrorCode code,
                                              String message,
                                              LlmFailureReason reason,
                                              boolean retryable,
                                              Long retryAfterMs,
                                              Integer statusCode) {
        return new LlmFailureClassification(code, message, reason, retryable, retryAfterMs, statusCode);
    }

    public static LlmFailureClassification cancelled() {
        return of(LlmErrorCode.LLM_CANCELLED,
                "Model request was cancelled.",
                LlmFailureReason.CANCELLED,
                false);
    }
}
