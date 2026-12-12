package com.flocier.domain.agent.runtime.event;

import lombok.Getter;

/**
 * 一次最终失败的模型步骤（non-terminal）。
 *
 * <p>与 {@code LLM_RESPONSE} 共用 llmInvocationId；失败行已落账本，
 * 该事件只负责把稳定错误码与真实耗时暴露给检查器/回放。</p>
 */
@Getter
public final class LlmFailedPayload implements RuntimeEventPayload {

    private final String llmInvocationId;
    private final Integer stepNo;
    private final String model;
    private final String scene;
    private final String status;
    private final String errorCode;
    private final String errorMessage;
    private final Long latencyMs;

    public LlmFailedPayload(String llmInvocationId, Integer stepNo, String model, String scene,
                            String status, String errorCode, String errorMessage, Long latencyMs) {
        this.llmInvocationId = llmInvocationId;
        this.stepNo = stepNo;
        this.model = model;
        this.scene = scene;
        this.status = status;
        this.errorCode = errorCode;
        this.errorMessage = errorMessage;
        this.latencyMs = latencyMs;
    }
}
