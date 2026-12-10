package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.agent.RunCancelledException;
import com.flocier.domain.agent.runtime.llm.LlmTimeoutException;
import com.flocier.domain.agent.runtime.llm.LlmUserFacingError;
import com.flocier.domain.agent.runtime.llm.retry.LlmErrorCode;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureClassification;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureClassifier;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureReason;
import org.junit.Test;

import java.net.SocketException;
import java.net.http.HttpTimeoutException;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * CUTE-D02：失败分类与中文文案只暴露稳定码，不透出 provider 原文。
 */
public class LlmFailureClassifierTest {

    @Test
    public void shouldClassifyTimeoutAsRetryableAndFallbackEligible() {
        LlmFailureClassification failure = LlmFailureClassifier.classify(
                new HttpTimeoutException("request timed out"));

        assertEquals(LlmErrorCode.LLM_TIMEOUT, failure.code());
        assertEquals(LlmFailureReason.TIMEOUT, failure.reason());
        assertTrue(failure.isRetryable());
        assertTrue(failure.isFallbackEligible());
    }

    @Test
    public void shouldClassifyRateLimitAsRetryable() {
        LlmFailureClassification failure = LlmFailureClassifier.classify(new StatusFailure(429));

        assertEquals(LlmErrorCode.LLM_RATE_LIMITED, failure.code());
        assertTrue(failure.isRetryable());
        assertEquals(Integer.valueOf(429), failure.statusCode());
    }

    @Test
    public void shouldClassifyServerErrorAsRetryable() {
        LlmFailureClassification failure = LlmFailureClassifier.classify(new StatusFailure(503));

        assertEquals(LlmErrorCode.LLM_SERVER_ERROR, failure.code());
        assertTrue(failure.isRetryable());
    }

    @Test
    public void shouldNotRetryInvalidRequest400() {
        LlmFailureClassification failure = LlmFailureClassifier.classify(new StatusFailure(400));

        assertEquals(LlmErrorCode.LLM_INVALID_REQUEST, failure.code());
        assertFalse(failure.isRetryable());
        assertFalse(failure.isFallbackEligible());
    }

    @Test
    public void shouldNotRetryAuthFailureButAllowFallbackModel() {
        LlmFailureClassification failure = LlmFailureClassifier.classify(new StatusFailure(401));

        assertEquals(LlmErrorCode.LLM_AUTH_FAILED, failure.code());
        assertFalse(failure.isRetryable());
        assertTrue(failure.isFallbackEligible());
    }

    @Test
    public void shouldClassifyContextOverflowAsNonRetryable() {
        LlmFailureClassification failure = LlmFailureClassifier.classify(
                new RuntimeException("This model's maximum context length is 8192 tokens"));

        assertEquals(LlmErrorCode.LLM_CONTEXT_EXCEEDED, failure.code());
        assertFalse(failure.isRetryable());
        assertFalse(failure.isFallbackEligible());
    }

    @Test
    public void shouldClassifyConnectionResetAsRetryableConnectionFailure() {
        LlmFailureClassification failure = LlmFailureClassifier.classify(
                new RuntimeIOException(new SocketException("Connection reset")));

        assertEquals(LlmErrorCode.LLM_CONNECTION_FAILED, failure.code());
        assertEquals(LlmFailureReason.NETWORK_ERROR, failure.reason());
        assertTrue(failure.isRetryable());
    }

    @Test
    public void shouldClassifyCertificateFailureAsTlsErrorWithoutRetry() {
        LlmFailureClassification failure = LlmFailureClassifier.classify(
                new RuntimeException("PKIX path building failed: unable to find valid certification path"));

        assertEquals(LlmErrorCode.LLM_TLS_ERROR, failure.code());
        assertFalse(failure.isRetryable());
        assertTrue(failure.isFallbackEligible());
    }

    @Test
    public void shouldClassifyCancellationAndNeverRetry() {
        LlmFailureClassification failure = LlmFailureClassifier.classify(new RunCancelledException());

        assertEquals(LlmErrorCode.LLM_CANCELLED, failure.code());
        assertTrue(failure.isCancelled());
        assertFalse(failure.isRetryable());
        assertFalse(failure.isFallbackEligible());
    }

    @Test
    public void shouldClassifyModelNotFoundAndAllowFallback() {
        LlmFailureClassification failure = LlmFailureClassifier.classify(new StatusFailure(404));

        assertEquals(LlmErrorCode.LLM_MODEL_NOT_FOUND, failure.code());
        assertFalse(failure.isRetryable());
        assertTrue(failure.isFallbackEligible());
    }

    @Test
    public void shouldKeepExistingTimeoutExceptionContract() {
        LlmFailureClassification failure = LlmFailureClassifier.classify(
                new LlmTimeoutException("timeout", new HttpTimeoutException("request timed out")));

        assertEquals(LlmErrorCode.LLM_TIMEOUT, failure.code());
        assertEquals("LLM_TIMEOUT", LlmTimeoutException.ERROR_CODE);
    }

    @Test
    public void shouldReturnCuratedChineseMessagesWithoutProviderText() {
        assertEquals("大模型请求超时，请稍后重试", LlmUserFacingError.messageFor(LlmErrorCode.LLM_TIMEOUT));
        assertEquals("大模型请求过于频繁，请稍后重试", LlmUserFacingError.messageFor(LlmErrorCode.LLM_RATE_LIMITED));
        assertEquals("大模型服务暂时不可用，请稍后重试", LlmUserFacingError.messageFor(LlmErrorCode.LLM_SERVER_ERROR));
        assertEquals("大模型连接中断，请稍后重试", LlmUserFacingError.messageFor(LlmErrorCode.LLM_CONNECTION_FAILED));
        assertEquals("大模型服务证书校验失败，请检查网络或代理配置", LlmUserFacingError.messageFor(LlmErrorCode.LLM_TLS_ERROR));
        assertEquals("对话内容已超出模型可处理的上下文长度，请缩短输入或开启新会话",
                LlmUserFacingError.messageFor(LlmErrorCode.LLM_CONTEXT_EXCEEDED));
        assertEquals("大模型请求参数不被支持，请检查模型配置后重试",
                LlmUserFacingError.messageFor(LlmErrorCode.LLM_INVALID_REQUEST));
        assertEquals("大模型服务鉴权失败，请检查模型密钥配置", LlmUserFacingError.messageFor(LlmErrorCode.LLM_AUTH_FAILED));
        assertEquals("大模型请求失败，请稍后重试", LlmUserFacingError.messageFor(LlmErrorCode.LLM_REQUEST_FAILED));
    }

    /** 测试用：带 HTTP 状态码的上游异常。 */
    static final class StatusFailure extends RuntimeException {
        private final int statusCode;

        StatusFailure(int statusCode) {
            super("upstream failure with status code " + statusCode);
            this.statusCode = statusCode;
        }

        public int getStatusCode() {
            return statusCode;
        }
    }

    /** 测试用：模拟网络 IO 包装异常。 */
    static final class RuntimeIOException extends RuntimeException {
        RuntimeIOException(Throwable cause) {
            super("I/O error on POST request", cause);
        }
    }
}
