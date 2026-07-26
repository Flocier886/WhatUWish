package com.flocier.domain.agent.runtime.event;

public record ArtifactCreatedPayload(String artifactId, String reference, String name,
                                     String artifactType, String mimeType, Long size,
                                     String summary, String visibility,
                                     String sourceToolInvocationId) implements RuntimeEventPayload {
}
