package com.flocier.domain.agent.runtime.event;

import org.springframework.util.StringUtils;

/**
 * LLM 正文/思考的非耐久 Live 增量（T-11）。
 *
 * <p>它只用于当前 SSE 会话的临时草稿，不写入 Runtime Event Ledger、LLM Invocation Ledger
 * 或 History Replay；最终 {@code LLM_RESPONSE} / {@code LLM_REASONING} 仍是权威全文。</p>
 *
 * <p>契约见 {@code docs/contracts/T-20261206-11-llm-stream-delta-contract.md}：
 * {@code llmInvocationId} 与最终事件相同，{@code scene} 按 {@code channel} 固定，
 * {@code chunkIndex} 在同一 {@code llmInvocationId + channel} 内从 1 严格递增。</p>
 */
public final class LlmStreamDeltaPayload implements RuntimeEventPayload {

    public static final String SCHEMA_VERSION = "llm.stream_delta.v1";
    public static final String CHANNEL_CONTENT = "content";
    public static final String CHANNEL_REASONING = "reasoning";
    public static final String SCENE_TOOL_ASK = "react_tool_ask";
    public static final String SCENE_REASONING = "llm_reasoning";
    public static final int MAX_TEXT_LENGTH = 2000;

    private final String schemaVersion;
    private final String llmInvocationId;
    private final Integer stepNo;
    private final String scene;
    private final String channel;
    private final int chunkIndex;
    private final String text;

    public LlmStreamDeltaPayload(String llmInvocationId, Integer stepNo, String channel,
                                 int chunkIndex, String text) {
        if (!StringUtils.hasText(llmInvocationId)
                || (stepNo != null && stepNo < 0)
                || !isKnownChannel(channel)
                || chunkIndex < 1
                // 允许纯空白增量；只拒绝 null 与空串（D-041 / 契约 §4）。
                || text == null || text.isEmpty()
                || text.length() > MAX_TEXT_LENGTH) {
            throw new IllegalArgumentException("LLM stream delta 不符合受控 Live 协议");
        }
        this.schemaVersion = SCHEMA_VERSION;
        this.llmInvocationId = llmInvocationId;
        this.stepNo = stepNo;
        this.scene = sceneFor(channel);
        this.channel = channel;
        this.chunkIndex = chunkIndex;
        this.text = text;
    }

    /** {@code scene} 只做展示/诊断，不参与草稿合并；按 channel 固定（D-041）。 */
    public static String sceneFor(String channel) {
        if (CHANNEL_CONTENT.equals(channel)) {
            return SCENE_TOOL_ASK;
        }
        if (CHANNEL_REASONING.equals(channel)) {
            return SCENE_REASONING;
        }
        return null;
    }

    private static boolean isKnownChannel(String channel) {
        return CHANNEL_CONTENT.equals(channel) || CHANNEL_REASONING.equals(channel);
    }

    public String getSchemaVersion() {
        return schemaVersion;
    }

    public String getLlmInvocationId() {
        return llmInvocationId;
    }

    public Integer getStepNo() {
        return stepNo;
    }

    public String getScene() {
        return scene;
    }

    public String getChannel() {
        return channel;
    }

    public int getChunkIndex() {
        return chunkIndex;
    }

    public String getText() {
        return text;
    }
}
