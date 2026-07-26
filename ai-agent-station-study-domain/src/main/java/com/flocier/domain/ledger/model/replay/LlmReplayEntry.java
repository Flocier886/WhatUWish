package com.flocier.domain.ledger.model.replay;

/** 模型响应的回放展示条目。 */
public record LlmReplayEntry(ReplayEntryMetadata metadata, String llmInvocationId,
                             String model, String scene, String text) implements ReplayTimelineEntry {
}
