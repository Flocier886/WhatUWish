package com.flocier.domain.agent.runtime.artifact;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolClient;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolResponseEntity;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.LinkedHashMap;
import java.util.Map;

/** 委托 Python artifact storage 端点执行受控读回。 */
@Component
@RequiredArgsConstructor
public class PythonArtifactStorageGateway implements ArtifactStorageGateway {
    private final PythonToolClient pythonToolClient;

    @Value("${agent.artifact-storage.python-service:http://localhost:18081}")
    private String pythonService;

    @Value("${agent.artifact-storage.python-endpoint:/api/v1/tools/execute}")
    private String pythonEndpoint;

    @Value("${agent.artifact-storage.preview-limit:4000}")
    private int previewLimit;

    @Override
    public ArtifactStorageReadResult read(ArtifactRuntimeReadReference reference, AgentContext context) {
        if (reference == null || !StringUtils.hasText(reference.getStorageKey())) {
            return ArtifactStorageReadResult.failure("artifact_reference_missing", "Artifact has no registered storage key.");
        }
        Map<String, Object> arguments = new LinkedHashMap<>();
        arguments.put("storageKey", reference.getStorageKey());
        ToolInvokeRequest request = ToolInvokeRequest.builder()
                .toolName("artifact_read")
                .toolCallId("storage-read-" + reference.getArtifactId())
                .arguments(arguments)
                .sourceHint("python")
                .requestId(context == null ? null : context.getRequestId())
                .sessionId(context == null ? null : context.getSessionId())
                .step(context == null ? null : context.getCurrentStep())
                .build();
        PythonToolResponseEntity response = pythonToolClient.execute(
                pythonService, pythonEndpoint, "artifact_read", request, context);
        if (response == null || !response.isSuccess()) {
            return ArtifactStorageReadResult.failure(
                    response == null ? "artifact_storage_unavailable" : response.getErrorCode(),
                    response == null ? "Artifact storage did not return a response." : response.getErrorMessage());
        }
        Object content = response.getStructured() == null ? null : response.getStructured().get("content");
        return ArtifactStorageReadResult.builder()
                .success(true)
                .reference(reference)
                .observation(response.getLlmObservation())
                .preview(boundedPreview(content == null ? "" : String.valueOf(content)))
                .build();
    }

    private String boundedPreview(String content) {
        int limit = Math.min(100_000, Math.max(1, previewLimit));
        return content.length() <= limit ? content : content.substring(0, limit);
    }
}
