package com.flocier.domain.ledger.model.replay;

/** 通用工具调用的回放展示条目，不携带完整请求或响应原文。 */
public record ToolReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId,
                              String toolInvocationId, String toolCallId, Integer stepNo,
                              String toolName, String status, String association,
                              String argumentsSummary, String observation,
                              String errorCode, String errorMessage) implements ReplayTimelineEntry {
}
