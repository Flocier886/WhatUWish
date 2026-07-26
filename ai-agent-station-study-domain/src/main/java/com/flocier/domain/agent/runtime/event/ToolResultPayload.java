package com.flocier.domain.agent.runtime.event;

import java.util.List;

public record ToolResultPayload(String toolInvocationId, String toolCallId,
                                String parentLlmInvocationId, Integer stepNo,
                                String toolName, String status, String association,
                                String argumentsSummary, String observation,
                                String errorCode, String errorMessage,
                                List<String> artifactIds) implements RuntimeEventPayload {
}
