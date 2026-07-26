package com.flocier.domain.agent.runtime.event;

public record LlmResponsePayload(String llmInvocationId, Integer stepNo, String model,
                                 String scene, String text) implements RuntimeEventPayload {
}
