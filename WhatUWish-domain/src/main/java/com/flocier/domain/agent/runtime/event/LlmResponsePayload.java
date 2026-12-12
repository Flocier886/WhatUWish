package com.flocier.domain.agent.runtime.event;

import lombok.Getter;

/** 模型响应事件的受控展示数据。 */
@Getter
public final class LlmResponsePayload implements RuntimeEventPayload {

    private final String llmInvocationId;
    private final Integer stepNo;
    private final String model;
    private final String scene;
    private final String text;
    /** 该轮模型响应携带的 tool call 数；null = 旧事件未知。 */
    private final Integer toolCallCount;
    /**
     * 思考耗时（毫秒），仅 LLM_REASONING 使用；null = 旧事件或耗时不可用。
     * 不接受负值，避免把异常时钟差分当作真实耗时。
     */
    private final Long durationMs;

    public LlmResponsePayload(String llmInvocationId, Integer stepNo, String model, String scene, String text) {
        this(llmInvocationId, stepNo, model, scene, text, null);
    }

    public LlmResponsePayload(String llmInvocationId, Integer stepNo, String model, String scene,
                              String text, Integer toolCallCount) {
        this(llmInvocationId, stepNo, model, scene, text, toolCallCount, null);
    }

    public LlmResponsePayload(String llmInvocationId, Integer stepNo, String model, String scene,
                              String text, Integer toolCallCount, Long durationMs) {
        this.llmInvocationId = llmInvocationId;
        this.stepNo = stepNo;
        this.model = model;
        this.scene = scene;
        this.text = text;
        this.toolCallCount = toolCallCount;
        this.durationMs = durationMs == null || durationMs < 0L ? null : durationMs;
    }
}
