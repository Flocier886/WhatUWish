package com.flocier.domain.agent.ledger.model.replay;

import lombok.Getter;

/** 模型响应的回放展示条目。 */
@Getter
public final class LlmReplayEntry implements ReplayTimelineEntry {

    private final ReplayEntryMetadata metadata;
    private final String llmInvocationId;
    /** ReAct 轮次；与 Live LLM_RESPONSE.payload.stepNo 同口径。 */
    private final Integer stepNo;
    private final String model;
    private final String scene;
    private final String text;
    /** 网关原生 reasoning；旧数据为 null。 */
    private final String reasoning;
    /** 本轮 tool call 数；null = 旧事件未知。 */
    private final Integer toolCallCount;

    public LlmReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId, Integer stepNo,
                          String model, String scene, String text) {
        this(metadata, llmInvocationId, stepNo, model, scene, text, null, null);
    }

    public LlmReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId, Integer stepNo,
                          String model, String scene, String text, String reasoning, Integer toolCallCount) {
        this.metadata = metadata;
        this.llmInvocationId = llmInvocationId;
        this.stepNo = stepNo;
        this.model = model;
        this.scene = scene;
        this.text = text;
        this.reasoning = reasoning;
        this.toolCallCount = toolCallCount;
    }
}
