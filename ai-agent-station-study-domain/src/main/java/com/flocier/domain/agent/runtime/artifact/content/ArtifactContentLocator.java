package com.flocier.domain.agent.runtime.artifact.content;

import lombok.Value;

/** 仅允许在内容访问服务与存储 Adapter 间传播的内部定位信息。 */
@Value
public class ArtifactContentLocator {
    String storageKey;
    String storageRef;

    public boolean isEmpty() {
        return (storageKey == null || storageKey.isBlank()) && (storageRef == null || storageRef.isBlank());
    }

    public String preferredKey() {
        return storageKey != null && !storageKey.isBlank() ? storageKey : storageRef;
    }
}
