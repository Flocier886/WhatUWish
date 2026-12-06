package com.flocier.domain.agent.runtime.artifact.lifecycle;

import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeDescriptor;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeSource;
import org.apache.commons.lang3.StringUtils;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * T-20261206-12：Artifact 逻辑身份的唯一解析入口。
 *
 * <p>逻辑 ID 只由 Run 与规范化工作区相对路径决定；fileHash 只表示版本。
 * 无相对路径时：上游已带协议 artifactId 则保留（富工具终态会引用该 ID），
 * 否则按 stableRef 回退；两种都标记 logical=false。</p>
 */
public final class ArtifactIdentity {

    public static final String LOGICAL_ID_PREFIX = "artifact-logical-v1|";
    public static final String STABLE_REF_ID_PREFIX = "artifact-stable-ref-v1|";

    private ArtifactIdentity() {
    }

    /** 身份解析结果。artifactId 始终非空（除非调用方提供空 descriptor ID，此时由 lifecycle 兜底 UUID）。 */
    public record Identity(String artifactId, boolean logical, String relativePath,
                           String stableRef, String reason) {
    }

    /**
     * 规范化工作区相对路径：只接受 outputs/ 下的相对路径。
     * 拒绝空、绝对路径、盘符、..、反斜杠与 outputs 根目录本身。
     */
    public static String normalizeRelativePath(String raw) {
        if (StringUtils.isBlank(raw)) {
            return null;
        }
        String value = raw.replace('\\', '/').trim();
        if (value.startsWith("/") || value.matches("^[A-Za-z]:.*")) {
            return null;
        }
        StringBuilder normalized = new StringBuilder();
        for (String segment : value.split("/")) {
            if (segment.isEmpty() || ".".equals(segment)) {
                continue;
            }
            if ("..".equals(segment)) {
                return null;
            }
            if (normalized.length() > 0) {
                normalized.append('/');
            }
            normalized.append(segment);
        }
        String path = normalized.toString();
        if (!path.startsWith("outputs/") || path.length() <= "outputs/".length()) {
            return null;
        }
        return path;
    }

    public static String logicalArtifactId(String runId, String normalizedRelativePath) {
        if (StringUtils.isBlank(runId) || StringUtils.isBlank(normalizedRelativePath)) {
            return null;
        }
        return UUID.nameUUIDFromBytes((LOGICAL_ID_PREFIX + runId + "|" + normalizedRelativePath)
                .getBytes(StandardCharsets.UTF_8)).toString();
    }

    public static String stableRefArtifactId(String runId, String stableRef) {
        if (StringUtils.isBlank(runId) || StringUtils.isBlank(stableRef)) {
            return null;
        }
        return UUID.nameUUIDFromBytes((STABLE_REF_ID_PREFIX + runId + "|" + stableRef)
                .getBytes(StandardCharsets.UTF_8)).toString();
    }

    /**
     * D3 回退优先级：metadata.relativePath → metadata.workspacePath → sourceId（须是合法 outputs/ 路径）
     * → stableRef（storageRef → storageKey → downloadUrl → previewUrl）。
     */
    public static String relativePathFrom(ArtifactRuntimeDescriptor descriptor, ArtifactRuntimeSource source) {
        if (descriptor != null && descriptor.getMetadata() != null) {
            Map<String, Object> metadata = descriptor.getMetadata();
            String path = normalizeRelativePath(stringValue(metadata.get("relativePath")));
            if (path != null) {
                return path;
            }
            path = normalizeRelativePath(stringValue(metadata.get("workspacePath")));
            if (path != null) {
                return path;
            }
        }
        if (descriptor != null) {
            return normalizeRelativePath(descriptor.getSourceId());
        }
        return null;
    }

    public static String stableRef(ArtifactRuntimeDescriptor descriptor) {
        if (descriptor == null) {
            return null;
        }
        return firstNonBlank(descriptor.getStorageRef(), descriptor.getStorageKey(),
                descriptor.getDownloadUrl(), descriptor.getPreviewUrl());
    }

    public static Identity resolve(String runId, ArtifactRuntimeDescriptor descriptor,
                                   ArtifactRuntimeSource source) {
        String path = relativePathFrom(descriptor, source);
        if (path != null) {
            String artifactId = logicalArtifactId(runId, path);
            if (artifactId != null) {
                return new Identity(artifactId, true, path, null, "logical");
            }
        }
        String ref = stableRef(descriptor);
        // 上游协议 ID 已被富工具终态校验直接引用；保留它，避免登记 ID 与工具返回 ID 分叉。
        String protocolId = descriptor == null ? null : descriptor.getArtifactId();
        if (StringUtils.isNotBlank(protocolId)) {
            return new Identity(protocolId, false, null, ref, "protocol_id");
        }
        if (ref != null) {
            String artifactId = stableRefArtifactId(runId, ref);
            if (artifactId != null) {
                return new Identity(artifactId, false, null, ref, "stable_ref");
            }
        }
        return new Identity(null, false, null, null, "version_only");
    }

    /** 给运行期 registry 使用的规范化 descriptor；能解析逻辑 ID 时替换 artifactId。 */
    public static ArtifactRuntimeDescriptor withResolvedArtifactId(ArtifactRuntimeSource source,
                                                                   ArtifactRuntimeDescriptor descriptor) {
        if (descriptor == null) {
            return null;
        }
        Identity identity = resolve(source == null ? null : source.getRunId(), descriptor, source);
        if (StringUtils.isBlank(identity.artifactId())
                || identity.artifactId().equals(descriptor.getArtifactId())) {
            return descriptor;
        }
        return descriptor.toBuilder().artifactId(identity.artifactId()).build();
    }

    public static String logKey(String runId, ArtifactRuntimeDescriptor descriptor, ArtifactRuntimeSource source) {
        Identity identity = resolve(runId, descriptor, source);
        if (!identity.logical() && identity.stableRef() == null) {
            return null;
        }
        return identity.artifactId();
    }

    private static String stringValue(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private static String firstNonBlank(String... values) {
        if (values == null) {
            return null;
        }
        for (String value : values) {
            if (StringUtils.isNotBlank(value)) {
                return value;
            }
        }
        return null;
    }

    /** 仅用于规范化比较；不改变原始路径大小写。 */
    public static String comparisonKey(String path) {
        return path == null ? null : path.toLowerCase(Locale.ROOT);
    }
}
