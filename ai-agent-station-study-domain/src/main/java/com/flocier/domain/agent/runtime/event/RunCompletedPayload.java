package com.flocier.domain.agent.runtime.event;

import java.util.List;

public record RunCompletedPayload(String status, String summary, List<String> artifactIds,
                                  String artifactSelection) implements RuntimeEventPayload {
}
