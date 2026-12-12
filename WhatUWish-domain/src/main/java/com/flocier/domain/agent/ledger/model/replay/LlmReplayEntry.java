package com.flocier.domain.agent.ledger.model.replay;

import lombok.Getter;

import java.util.Locale;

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
    /** 账本状态；旧数据为 null。 */
    private final String status;
    private final String errorCode;
    private final String errorMessage;
    /** 真实调用耗时；旧数据为 null。 */
    private final Long latencyMs;

    public LlmReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId, Integer stepNo,
                          String model, String scene, String text) {
        this(metadata, llmInvocationId, stepNo, model, scene, text, null, null, null, null, null, null);
    }

    public LlmReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId, Integer stepNo,
                          String model, String scene, String text, String reasoning, Integer toolCallCount) {
        this(metadata, llmInvocationId, stepNo, model, scene, text, reasoning, toolCallCount, null, null, null, null);
    }

    public LlmReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId, Integer stepNo,
                          String model, String scene, String text, String reasoning, Integer toolCallCount,
                          String status, String errorCode, String errorMessage, Long latencyMs) {
        this.metadata = metadata;
        this.llmInvocationId = llmInvocationId;
        this.stepNo = stepNo;
        this.model = model;
        this.scene = scene;
        this.text = text;
        this.reasoning = reasoning;
        this.toolCallCount = toolCallCount;
        this.status = status;
        this.errorCode = errorCode;
        this.errorMessage = errorMessage;
        this.latencyMs = latencyMs;
    }

    /** 失败/取消的模型步骤在回放中只呈现错误与耗时，不伪造空正文响应。 */
    public boolean isFailed() {
        if (status == null) {
            return false;
        }
        String normalized = status.trim().toUpperCase(Locale.ROOT);
        return "FAILED".equals(normalized) || "ERROR".equals(normalized) || "CANCELLED".equals(normalized);
    }
}
