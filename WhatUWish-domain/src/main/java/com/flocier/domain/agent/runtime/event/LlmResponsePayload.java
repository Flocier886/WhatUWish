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

    public LlmResponsePayload(String llmInvocationId, Integer stepNo, String model, String scene, String text) {
        this(llmInvocationId, stepNo, model, scene, text, null);
    }

    public LlmResponsePayload(String llmInvocationId, Integer stepNo, String model, String scene,
                              String text, Integer toolCallCount) {
        this.llmInvocationId = llmInvocationId;
        this.stepNo = stepNo;
        this.model = model;
        this.scene = scene;
        this.text = text;
        this.toolCallCount = toolCallCount;
    }
}
