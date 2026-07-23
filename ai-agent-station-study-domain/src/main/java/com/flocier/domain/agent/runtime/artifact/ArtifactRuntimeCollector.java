package com.flocier.domain.agent.runtime.artifact;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolResponseEntity;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Component;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/**
 * 从工具结果中收集“工具明确声明”的运行时产物。
 * 边界：只识别 artifacts / generatedArtifacts / map 型 artifactRefs，不从普通 observation 或普通 structuredOutput 猜产物。
 */
@Component
public class ArtifactRuntimeCollector {

    public List<ArtifactRuntimeDescriptor> collect(ToolInvokeRequest request,
                                                   ToolExecutionResult result,
                                                   AgentContext context) {
        if (result == null) {
            return List.of();
        }
        List<ArtifactRuntimeDescriptor> collected = new ArrayList<>();
        collectFromRawPayload(result.getRawPayload(), request, result, collected);
        collectFromStructuredOutput(result.getStructuredOutput(), request, result, collected);
        return List.copyOf(collected);
    }

    private void collectFromRawPayload(Object rawPayload,
                                       ToolInvokeRequest request,
                                       ToolExecutionResult result,
                                       List<ArtifactRuntimeDescriptor> target) {
        if (rawPayload instanceof PythonToolResponseEntity response) {
            addArtifactMaps(response.getArtifacts(), inferSourceType(request, result), request, result, target);
            return;
        }
        if (rawPayload instanceof Map<?, ?> map) {
            addArtifactList(map.get("artifacts"), inferSourceType(request, result), request, result, target);
        }
    }

    private void collectFromStructuredOutput(Object structuredOutput,
                                             ToolInvokeRequest request,
                                             ToolExecutionResult result,
                                             List<ArtifactRuntimeDescriptor> target) {
        if (!(structuredOutput instanceof Map<?, ?> map)) {
            return;
        }
        addArtifactList(map.get("generatedArtifacts"), "skill_generated_artifact", request, result, target);
        addArtifactList(map.get("artifacts"), inferSourceType(request, result), request, result, target);
        addArtifactList(map.get("artifactRefs"), inferSourceType(request, result), request, result, target);
    }

    private void addArtifactList(Object rawList,
                                 String defaultSourceType,
                                 ToolInvokeRequest request,
                                 ToolExecutionResult result,
                                 List<ArtifactRuntimeDescriptor> target) {
        if (!(rawList instanceof List<?> list)) {
            return;
        }
        for (Object item : list) {
            if (item instanceof Map<?, ?> map) {
                ArtifactRuntimeDescriptor descriptor = fromMap(map, defaultSourceType, request, result);
                if (descriptor != null) {
                    target.add(descriptor);
                }
            }
        }
    }

    private void addArtifactMaps(List<Map<String, Object>> maps,
                                 String defaultSourceType,
                                 ToolInvokeRequest request,
                                 ToolExecutionResult result,
                                 List<ArtifactRuntimeDescriptor> target) {
        if (maps == null || maps.isEmpty()) {
            return;
        }
        for (Map<String, Object> map : maps) {
            ArtifactRuntimeDescriptor descriptor = fromMap(map, defaultSourceType, request, result);
            if (descriptor != null) {
                target.add(descriptor);
            }
        }
    }

    private ArtifactRuntimeDescriptor fromMap(Map<?, ?> raw,
                                              String defaultSourceType,
                                              ToolInvokeRequest request,
                                              ToolExecutionResult result) {
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        Map<String, Object> map = copyMap(raw);
        String path = stringValue(map.get("path"));
        String artifactId = stringValue(map.get("artifactId"));
        String storageKey = stringValue(map.get("storageKey"));
        String downloadUrl = stringValue(map.get("downloadUrl"));
        String previewUrl = stringValue(map.get("previewUrl"));
        String storageRef = firstNonBlank(stringValue(map.get("storageRef")), path);
        String stableRef = firstNonBlank(storageRef, storageKey, downloadUrl, previewUrl);
        if (StringUtils.isBlank(stableRef)) {
            return null;
        }
        String fileName = firstNonBlank(
                stringValue(map.get("fileName")),
                stringValue(map.get("artifactName")),
                fileNameFromPath(path),
                fileNameFromPath(storageRef),
                fileNameFromPath(storageKey),
                stringValue(map.get("name"))
        );
        if (StringUtils.isBlank(fileName)) {
            return null;
        }
        artifactId = firstNonBlank(artifactId, stableArtifactId(stableRef));
        String toolName = result == null ? null : result.getToolName();
        String sourceType = firstNonBlank(stringValue(map.get("sourceType")), defaultSourceType, inferSourceType(request, result));
        return ArtifactRuntimeDescriptor.builder()
                .artifactId(artifactId)
                .name(firstNonBlank(stringValue(map.get("name")), stringValue(map.get("artifactName")), fileName))
                .artifactType(firstNonBlank(stringValue(map.get("artifactType")), stringValue(map.get("type")), typeFromFileName(fileName)))
                .artifactRole(firstNonBlank(stringValue(map.get("artifactRole")), "output"))
                .visibility(firstNonBlank(stringValue(map.get("visibility")), "visible"))
                .sourceType(sourceType)
                .sourceId(firstNonBlank(stringValue(map.get("sourceId")), stringValue(map.get("skillExecutionId"))))
                .sourceName(firstNonBlank(stringValue(map.get("sourceName")), toolName))
                .fileName(fileName)
                .storageType(firstNonBlank(stringValue(map.get("storageType")), inferStorageType(storageRef, storageKey, downloadUrl, previewUrl)))
                .storageRef(storageRef)
                .storageKey(storageKey)
                .downloadUrl(downloadUrl)
                .previewUrl(previewUrl)
                .contentSummary(firstNonBlank(stringValue(map.get("contentSummary")), stringValue(map.get("summary"))))
                .mimeType(firstNonBlank(stringValue(map.get("mimeType")), inferMimeType(fileName)))
                .fileSize(longValue(firstNonNull(map.get("fileSize"), map.get("size"))))
                .fileHash(stringValue(map.get("fileHash")))
                .metadata(metadata(map))
                .build();
    }

    private String inferSourceType(ToolInvokeRequest request, ToolExecutionResult result) {
        String toolName = firstNonBlank(
                result == null ? null : result.getToolName(),
                request == null ? null : request.getToolName()
        );
        if ("artifact_save".equals(toolName)) {
            return "artifact_save";
        }
        if ("file_write".equals(toolName)) {
            return "file_write";
        }
        if ("skill_script_runner".equals(toolName) || "skill".equals(result == null ? null : result.getSourceType())) {
            return "skill_generated_artifact";
        }
        if ("python".equals(result == null ? null : result.getSourceType())) {
            return "python_artifact";
        }
        return "tool_output";
    }

    private Map<String, Object> metadata(Map<String, Object> map) {
        Object rawMetadata = map.get("metadata");
        if (rawMetadata instanceof Map<?, ?> metadata) {
            return copyMap(metadata);
        }
        return new LinkedHashMap<>();
    }

    private Map<String, Object> copyMap(Map<?, ?> source) {
        Map<String, Object> result = new LinkedHashMap<>();
        source.forEach((key, value) -> {
            if (key != null) {
                result.put(String.valueOf(key), value);
            }
        });
        return result;
    }

    private String inferStorageType(String storageRef, String storageKey, String downloadUrl, String previewUrl) {
        if (StringUtils.isNotBlank(storageKey)) {
            return "object_key";
        }
        if (StringUtils.isNotBlank(downloadUrl) || StringUtils.isNotBlank(previewUrl) || looksLikeUrl(storageRef)) {
            return "url";
        }
        return "file_ref";
    }

    private boolean looksLikeUrl(String value) {
        return value != null && (value.startsWith("http://") || value.startsWith("https://"));
    }

    private String typeFromFileName(String fileName) {
        String suffix = suffix(fileName);
        return StringUtils.isBlank(suffix) ? "file" : suffix;
    }

    private String inferMimeType(String fileName) {
        String suffix = suffix(fileName).toLowerCase(Locale.ROOT);
        return switch (suffix) {
            case "md", "markdown" -> "text/markdown";
            case "txt", "log" -> "text/plain";
            case "json" -> "application/json";
            case "csv" -> "text/csv";
            case "html", "htm" -> "text/html";
            case "png" -> "image/png";
            case "jpg", "jpeg" -> "image/jpeg";
            case "gif" -> "image/gif";
            case "pdf" -> "application/pdf";
            default -> null;
        };
    }

    private String suffix(String fileName) {
        if (StringUtils.isBlank(fileName)) {
            return "";
        }
        int index = fileName.lastIndexOf('.');
        return index < 0 || index == fileName.length() - 1 ? "" : fileName.substring(index + 1);
    }

    private String stableArtifactId(String stableRef) {
        if (StringUtils.isBlank(stableRef)) {
            return null;
        }
        return UUID.nameUUIDFromBytes(stableRef.getBytes(StandardCharsets.UTF_8)).toString();
    }

    private String fileNameFromPath(String value) {
        if (StringUtils.isBlank(value)) {
            return null;
        }
        try {
            return Path.of(value).getFileName().toString();
        } catch (Exception ignored) {
            String normalized = value.replace('\\', '/');
            int index = normalized.lastIndexOf('/');
            return index >= 0 ? normalized.substring(index + 1) : normalized;
        }
    }

    private Object firstNonNull(Object... candidates) {
        if (candidates == null) {
            return null;
        }
        for (Object candidate : candidates) {
            if (candidate != null) {
                return candidate;
            }
        }
        return null;
    }

    private Long longValue(Object value) {
        if (value instanceof Number number) {
            return number.longValue();
        }
        if (value == null) {
            return null;
        }
        try {
            return Long.parseLong(String.valueOf(value));
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private String stringValue(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private String firstNonBlank(String... candidates) {
        if (candidates == null) {
            return null;
        }
        for (String candidate : candidates) {
            if (StringUtils.isNotBlank(candidate)) {
                return candidate;
            }
        }
        return null;
    }
}
