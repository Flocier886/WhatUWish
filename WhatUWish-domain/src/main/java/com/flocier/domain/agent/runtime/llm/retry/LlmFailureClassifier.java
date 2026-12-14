package com.flocier.domain.agent.runtime.llm.retry;

import com.flocier.domain.agent.runtime.llm.LlmCallException;

/**
 * 模型请求失败分类器。
 *
 * <p>判定顺序有意义：
 * <ol>
 *   <li>取消（不是错误，优先级最高）</li>
 *   <li>超时 → 429 → 529 → 401/403 → 404 → 上下文超限 → 400/422 → 5xx</li>
 *   <li>证书/TLS → 网络中断</li>
 *   <li>provider 显式标记可重试 → 兼容兜底</li>
 * </ol>
 */
public final class LlmFailureClassifier {

    private LlmFailureClassifier() {
    }

    public static LlmFailureClassification classify(Throwable error) {
        return classify(error, false);
    }

    /**
     * @param aborted 调用方已知的取消状态（例如 Run 已 stop）；为 true 时一律归为取消
     */
    public static LlmFailureClassification classify(Throwable error, boolean aborted) {
        if (error == null) {
            return LlmFailureClassification.of(LlmErrorCode.LLM_REQUEST_FAILED,
                    "Model request failed.", LlmFailureReason.UNKNOWN, false);
        }

        Throwable unwrapped = LlmFailureInspector.unwrap(error);
        Integer statusCode = LlmFailureInspector.statusCode(unwrapped);
        Long retryAfterMs = LlmFailureInspector.parseRetryAfterMs(
                LlmFailureInspector.responseHeaders(unwrapped));

        if (aborted || LlmFailureInspector.isCancellation(unwrapped)) {
            return LlmFailureClassification.cancelled();
        }

        // 已稳定的领域失败（例如流适配器把 provider finish_reason=error 映射为
        // LLM_SERVER_ERROR）保留其既有错误码与可重试判定，不被二次分类成 UNKNOWN。
        // 沿因果链查找：Reactor/SDK 可能用通用异常包裹本域稳定失败。
        for (Throwable current : LlmFailureInspector.causeChain(unwrapped)) {
            if (current instanceof LlmCallException stableFailure
                    && stableFailure.getClassification() != null) {
                return stableFailure.getClassification();
            }
        }

        if (LlmFailureInspector.isTimeout(unwrapped, statusCode)) {
            return LlmFailureClassification.of(
                    LlmErrorCode.LLM_TIMEOUT,
                    "Model request timed out.",
                    LlmFailureReason.TIMEOUT,
                    true,
                    retryAfterMs,
                    statusCode);
        }

        if (statusCode != null && statusCode == 429) {
            return LlmFailureClassification.of(
                    LlmErrorCode.LLM_RATE_LIMITED,
                    "Provider rate limited the model request.",
                    LlmFailureReason.RATE_LIMITED,
                    true,
                    retryAfterMs,
                    statusCode);
        }

        if (statusCode != null && statusCode == 529) {
            return LlmFailureClassification.of(
                    LlmErrorCode.LLM_SERVER_ERROR,
                    "Provider is overloaded.",
                    LlmFailureReason.PROVIDER_OVERLOADED,
                    true,
                    retryAfterMs,
                    statusCode);
        }

        if (statusCode != null && (statusCode == 401 || statusCode == 403)) {
            return LlmFailureClassification.of(
                    LlmErrorCode.LLM_AUTH_FAILED,
                    "Provider authentication failed.",
                    LlmFailureReason.AUTH_FAILED,
                    false,
                    null,
                    statusCode);
        }

        if (statusCode != null && statusCode == 404) {
            return LlmFailureClassification.of(
                    LlmErrorCode.LLM_MODEL_NOT_FOUND,
                    "Model or endpoint was not found.",
                    LlmFailureReason.MODEL_NOT_FOUND,
                    false,
                    null,
                    statusCode);
        }

        if (LlmFailureInspector.isContextExceededFailure(unwrapped)) {
            return LlmFailureClassification.of(
                    LlmErrorCode.LLM_CONTEXT_EXCEEDED,
                    "Model request exceeded the provider context window.",
                    LlmFailureReason.CONTEXT_EXCEEDED,
                    false,
                    null,
                    statusCode);
        }

        if (statusCode != null && (statusCode == 400 || statusCode == 422)) {
            return LlmFailureClassification.of(
                    LlmErrorCode.LLM_INVALID_REQUEST,
                    "Provider rejected the model request.",
                    LlmFailureReason.INVALID_REQUEST,
                    false,
                    null,
                    statusCode);
        }

        if (statusCode != null && statusCode >= 500) {
            return LlmFailureClassification.of(
                    LlmErrorCode.LLM_SERVER_ERROR,
                    "Provider returned a server error.",
                    LlmFailureReason.SERVER_ERROR,
                    true,
                    retryAfterMs,
                    statusCode);
        }

        // 证书校验失败是配置问题，重试永远不会成功；握手被打断是可恢复瞬态故障。
        if (LlmFailureInspector.isCertificateValidationFailure(unwrapped)) {
            return LlmFailureClassification.of(
                    LlmErrorCode.LLM_TLS_ERROR,
                    "TLS validation failed for the provider request.",
                    LlmFailureReason.TLS_ERROR,
                    false,
                    null,
                    statusCode);
        }

        if (LlmFailureInspector.isTlsHandshakeInterrupt(unwrapped)
                || LlmFailureInspector.isNetworkFailure(unwrapped)) {
            return LlmFailureClassification.of(
                    LlmErrorCode.LLM_CONNECTION_FAILED,
                    "Network connection failed for the provider request.",
                    LlmFailureReason.NETWORK_ERROR,
                    true,
                    retryAfterMs,
                    statusCode);
        }

        if (LlmFailureInspector.isProviderMarkedRetryable(unwrapped)) {
            return LlmFailureClassification.of(
                    LlmErrorCode.LLM_REQUEST_FAILED,
                    "Provider marked the model request as retryable.",
                    LlmFailureReason.SERVER_ERROR,
                    true,
                    retryAfterMs,
                    statusCode);
        }

        return LlmFailureClassification.of(
                LlmErrorCode.LLM_REQUEST_FAILED,
                "Model request failed.",
                LlmFailureReason.UNKNOWN,
                false,
                retryAfterMs,
                statusCode);
    }
}
