package com.flocier.domain.agent.runtime.agent.tool.rich.deepsearch;

import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.LinkedHashMap;
import java.util.Map;

/** Python 已原子发布的研究 artifact 描述；本阶段只读取，不写入 Java Artifact Ledger。 */
@Data
@NoArgsConstructor
public class DeepSearchArtifactDescriptor {

    private String artifactId;
    private String name;
    private String artifactType;
    private String artifactRole;
    private String visibility;
    private String sourceType;
    private String sourceName;
    private String fileName;
    private String storageType;
    private String storageKey;
    private String storageRef;
    private String contentSummary;
    private String mimeType;
    private Long fileSize;
    private String fileHash;
    private Map<String, Object> metadata = new LinkedHashMap<>();
}
