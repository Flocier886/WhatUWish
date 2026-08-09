package com.flocier.infrastructure.artifact;

import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentLocator;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentStore;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentStoreException;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactStoredContent;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;

/** 当前 Python Artifact storage 的受控本地 Adapter。 */
@Component
public class LocalArtifactContentStore implements ArtifactContentStore {
    private final Path root;

    public LocalArtifactContentStore(@Value("${artifact.content.local-root:}") String configuredRoot) {
        String envRoot = System.getenv("AI_AGENT_ARTIFACT_STORAGE_DIR");
        String value = configuredRoot == null || configuredRoot.isBlank() ? envRoot : configuredRoot;
        this.root = (value == null || value.isBlank() ? Path.of("data", "artifact-storage") : Path.of(value)).toAbsolutePath().normalize();
    }

    @Override
    public ArtifactStoredContent inspect(ArtifactContentLocator locator) {
        Path path = resolve(locator);
        try {
            return new ArtifactStoredContent(Files.size(path));
        } catch (IOException exception) {
            throw new ArtifactContentStoreException("ARTIFACT_UNAVAILABLE", exception);
        }
    }

    @Override
    public InputStream openDownload(ArtifactContentLocator locator) {
        Path path = resolve(locator);
        try {
            return Files.newInputStream(path);
        } catch (IOException exception) {
            throw new ArtifactContentStoreException("ARTIFACT_UNAVAILABLE", exception);
        }
    }

    @Override
    public byte[] readPreview(ArtifactContentLocator locator, int maxBytes) {
        Path path = resolve(locator);
        try (InputStream input = Files.newInputStream(path)) {
            byte[] bytes = input.readNBytes(maxBytes + 1);
            if (bytes.length > maxBytes) {
                throw new ArtifactContentStoreException("PREVIEW_LIMIT");
            }
            return bytes;
        } catch (ArtifactContentStoreException exception) {
            throw exception;
        } catch (IOException exception) {
            throw new ArtifactContentStoreException("ARTIFACT_UNAVAILABLE", exception);
        }
    }

    private Path resolve(ArtifactContentLocator locator) {
        if (locator == null || locator.preferredKey() == null || locator.preferredKey().isBlank()) {
            throw new ArtifactContentStoreException("ARTIFACT_UNAVAILABLE");
        }
        Path candidate = root.resolve(locator.preferredKey().replace('\\', '/')).normalize();
        if (!candidate.startsWith(root) || !Files.isRegularFile(candidate)) {
            throw new ArtifactContentStoreException("ARTIFACT_UNAVAILABLE");
        }
        return candidate;
    }
}
