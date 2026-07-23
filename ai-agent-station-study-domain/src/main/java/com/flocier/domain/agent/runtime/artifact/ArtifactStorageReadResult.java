package com.flocier.domain.agent.runtime.artifact;

import lombok.Builder;
import lombok.Value;

/** 存储网关返回的受控 artifact 预览。 */
@Value
@Builder
public class ArtifactStorageReadResult {
    boolean success;
    ArtifactRuntimeReadReference reference;
    String observation;
    String preview;
    String errorCode;
    String errorMessage;

    public static ArtifactStorageReadResult failure(String code, String message) {
        return ArtifactStorageReadResult.builder()
                .success(false)
                .errorCode(code)
                .errorMessage(message)
                .build();
    }
}
