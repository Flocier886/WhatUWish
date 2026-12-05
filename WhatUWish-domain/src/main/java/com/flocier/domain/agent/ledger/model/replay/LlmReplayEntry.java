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

    public LlmReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId, Integer stepNo,
                          String model, String scene, String text) {
        this.metadata = metadata;
        this.llmInvocationId = llmInvocationId;
        this.stepNo = stepNo;
        this.model = model;
        this.scene = scene;
        this.text = text;
    }
}
