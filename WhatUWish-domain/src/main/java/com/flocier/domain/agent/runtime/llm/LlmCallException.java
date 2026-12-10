package com.flocier.domain.agent.runtime.llm;

import com.flocier.domain.agent.runtime.llm.retry.LlmErrorCode;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureClassification;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureReason;

/**
 * LLM 调用的稳定失败异常：只携带稳定错误码与已净化的中文文案。
 *
 * <p>账本与 Runtime Event 直接读取 {@link #getErrorCode()} / {@link #getUserMessage()}，
 * 不落 provider 原文或堆栈。超时沿用 {@link LlmTimeoutException}，保持既有错误合同。</p>
 */
public class LlmCallException extends RuntimeException {

    private final LlmFailureClassification classification;
    private final String userMessage;

    public LlmCallException(LlmFailureClassification classification, String userMessage, Throwable cause) {
        super(userMessage, cause);
        this.classification = classification;
        this.userMessage = userMessage;
    }

    public LlmFailureClassification getClassification() {
        return classification;
    }

    public String getErrorCode() {
        return classification == null || classification.code() == null
                ? LlmErrorCode.LLM_REQUEST_FAILED.code()
                : classification.code().code();
    }

    public String getUserMessage() {
        return userMessage;
    }

    public LlmFailureReason getReason() {
        return classification == null ? LlmFailureReason.UNKNOWN : classification.reason();
    }
}
