package com.flocier.domain.agent.model.entity;

import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeBinding;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeDescriptor;
import lombok.Builder;
import lombok.Value;

/** 最终响应中单个可交付 artifact 的元数据。 */
@Value
@Builder
public class ArtifactDeliveryFileEntity {
    String artifactKey;
    String artifactId;
    String fileName;
    String artifactType;
    String storageKey;
    String mimeType;
    Long fileSize;
    String contentSummary;

    public static ArtifactDeliveryFileEntity from(ArtifactRuntimeBinding binding) {
        if (binding == null || binding.getDescriptor() == null) {
            return null;
        }
        ArtifactRuntimeDescriptor descriptor = binding.getDescriptor();
        return ArtifactDeliveryFileEntity.builder()
                .artifactKey(binding.artifactKey())
                .artifactId(descriptor.getArtifactId())
                .fileName(descriptor.getFileName())
                .artifactType(descriptor.getArtifactType())
                .storageKey(descriptor.getStorageKey())
                .mimeType(descriptor.getMimeType())
                .fileSize(descriptor.getFileSize())
                .contentSummary(descriptor.getContentSummary())
                .build();
    }
}
