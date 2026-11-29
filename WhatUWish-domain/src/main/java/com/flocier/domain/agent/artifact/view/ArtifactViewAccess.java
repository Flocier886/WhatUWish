package com.flocier.domain.agent.artifact.view;

import lombok.Builder;
import lombok.Getter;

/** Artifact 访问态与不可用原因；AVAILABLE 时 reason/message 必须为 null。 */
@Getter
@Builder
public final class ArtifactViewAccess {
    private final String state;
    private final String missingReason;
    private final String missingMessage;
}
