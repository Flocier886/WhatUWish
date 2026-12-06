package com.flocier.domain.agent.runtime.artifact.lifecycle;

import lombok.Builder;
import lombok.Value;

import java.util.LinkedHashMap;
import java.util.Map;

/** 统一 Artifact 登记命令：自动/显式/Rich/账本兜底四条链共用。 */
@Value
@Builder(toBuilder = true)
public class ArtifactRegistrationCommand {

    String runId;
    String sessionId;
    String requestId;
    String traceId;
    String toolInvocationId;
    String toolCallId;

    String sourceType;
    String sourceId;
    String sourceName;

    String artifactRole;
    String visibility;
    String artifactType;
    String artifactName;
    String fileName;

    String storageType;
    String storageRef;
    String storageKey;
    String downloadUrl;
    String previewUrl;

    String contentSummary;
    String mimeType;
    Long fileSize;
    Long size;
    String fileHash;

    /** 已校验的工作区相对路径；由入口按 D3 优先级解析后传入。 */
    String relativePath;
    /** 无逻辑路径时的版本身份兜底（Python descriptor artifactId）。 */
    String descriptorArtifactId;

    @Builder.Default
    Map<String, Object> metadata = new LinkedHashMap<>();
    @Builder.Default
    Map<String, Object> ext = new LinkedHashMap<>();

    public Long effectiveFileSize() {
        return fileSize != null ? fileSize : size;
    }
}
