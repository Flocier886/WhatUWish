package com.flocier.domain.agent.artifact.view;

/** ArtifactViewV1 中非 AVAILABLE 访问态的可读原因。 */
public enum ArtifactMissingReason {
    DELETED,
    EXPIRED,
    ACCESS_DENIED,
    STORAGE_UNAVAILABLE,
    UNKNOWN
}
