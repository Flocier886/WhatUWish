package com.flocier.domain.agent.runtime.event;

import org.springframework.util.StringUtils;

/**
 * 工具调用参数的非耐久 Live 增量（T-142a）。
 *
 * <p>它只在当前 SSE 会话内用于“准备调用某个工具”的参数草稿，不写入 Runtime Event Ledger、
 * LLM Invocation Ledger 或 History Replay；参数完成后的 {@code TOOL_STARTED.argumentsSummary}
 * 仍是权威摘要。</p>
 *
 * <p>契约：{@code toolCallId} 必须非空；{@code chunkIndex} 在同一 {@code toolCallId} 内
 * 从 1 严格递增；{@code argumentsDelta} 是脱敏后的新增文本，单帧不超过
 * {@link #MAX_ARGUMENTS_DELTA_LENGTH} 字符且不拆代理对。</p>
 */
public record ToolArgsDeltaPayload(String llmInvocationId, Integer stepNo, String toolCallId,
                                   String toolName, String argumentsDelta, int chunkIndex)
        implements RuntimeEventPayload {

    /** 与 LLM_STREAM_DELTA 单帧上限保持一致。 */
    public static final int MAX_ARGUMENTS_DELTA_LENGTH = 2000;

    public ToolArgsDeltaPayload {
        if (!StringUtils.hasText(llmInvocationId)
                || (stepNo != null && stepNo < 0)
                || !StringUtils.hasText(toolCallId)
                || argumentsDelta == null || argumentsDelta.isEmpty()
                || argumentsDelta.length() > MAX_ARGUMENTS_DELTA_LENGTH
                || chunkIndex < 1) {
            throw new IllegalArgumentException("Tool args delta 不符合受控 Live 协议");
        }
    }
}
