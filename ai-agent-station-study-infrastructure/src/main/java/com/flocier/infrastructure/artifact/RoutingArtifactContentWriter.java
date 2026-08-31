package com.flocier.infrastructure.artifact;

import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentWriteRequest;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentWriter;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactStoredContent;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/** 按调用方明确声明的 storageType 路由，不把上传隐式落到任意存储后端。 */
@Component
public class RoutingArtifactContentWriter implements ArtifactContentWriter {
    private final Map<String, ArtifactContentWriterBackend> backends;

    public RoutingArtifactContentWriter(List<ArtifactContentWriterBackend> values) {
        Map<String, ArtifactContentWriterBackend> registered = new LinkedHashMap<>();
        for (ArtifactContentWriterBackend backend : values) {
            for (String storageType : backend.storageTypes()) {
                if (registered.putIfAbsent(storageType, backend) != null) {
                    throw new IllegalStateException("duplicate Artifact content writer: " + storageType);
                }
            }
        }
        this.backends = Map.copyOf(registered);
    }

    @Override
    public ArtifactStoredContent write(ArtifactContentWriteRequest request) {
        if (request == null || request.getStorageType() == null || request.getStorageType().isBlank()) {
            throw new IllegalArgumentException("Artifact write storage type is required");
        }
        ArtifactContentWriterBackend backend = backends.get(request.getStorageType());
        if (backend == null) throw new IllegalArgumentException("Artifact write storage type is unavailable");
        return backend.write(request);
    }
}
