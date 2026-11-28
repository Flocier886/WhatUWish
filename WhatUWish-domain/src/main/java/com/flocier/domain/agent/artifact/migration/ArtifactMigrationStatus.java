package com.flocier.domain.agent.artifact.migration;

public enum ArtifactMigrationStatus {
    READY,
    MIGRATED,
    ROLLED_BACK,
    SKIPPED,
    FAILED
}
