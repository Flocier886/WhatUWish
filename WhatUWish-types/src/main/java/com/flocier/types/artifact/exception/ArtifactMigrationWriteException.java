package com.flocier.types.artifact.exception;

public class ArtifactMigrationWriteException extends RuntimeException {
    public ArtifactMigrationWriteException(String code) {
        super(code);
    }
}
