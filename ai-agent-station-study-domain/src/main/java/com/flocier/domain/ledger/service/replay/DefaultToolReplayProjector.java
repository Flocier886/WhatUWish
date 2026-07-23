package com.flocier.domain.ledger.service.replay;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.ledger.model.execution.ExecutionToolInvocation;
import com.flocier.domain.ledger.model.replay.ReplayEvent;
import com.flocier.domain.ledger.model.replay.ReplayEventType;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 普通工具的受控回放投影，不暴露完整 request/response payload。 */
@Component
public class DefaultToolReplayProjector implements ToolReplayProjector {
    @Override
    public boolean supports(String toolName) {
        return true;
    }

    @Override
    public ReplayEvent project(ExecutionToolInvocation view, int sequence) {
        ToolInvocationLedgerEntity tool = view.getToolInvocation();
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("toolName", tool.getToolName());
        payload.put("status", tool.getStatus());
        payload.put("association", view.getAssociation().name());
        payload.put("arguments", controlledArguments(tool));
        String observation = observation(tool);
        if (StringUtils.hasText(observation)) {
            payload.put("observation", observation);
        }
        if (!"SUCCESS".equalsIgnoreCase(tool.getStatus()) && StringUtils.hasText(tool.getErrorMessage())) {
            payload.put("errorCode", tool.getErrorCode());
            payload.put("errorMessage", tool.getErrorMessage());
        }
        List<String> artifactRefs = view.getArtifacts().stream().map(this::artifactRef).filter(StringUtils::hasText).toList();
        return ReplayEvent.builder()
                .eventId("tool:" + tool.getToolInvocationId())
                .sequence(sequence)
                .type(ReplayEventType.TOOL_RESULT)
                .occurredAt(tool.getFinishedAt() == null ? tool.getStartedAt() : tool.getFinishedAt())
                .runId(tool.getRunId())
                .llmInvocationId(view.getParentLlmInvocationId())
                .toolInvocationId(tool.getToolInvocationId())
                .fallback(view.getAssociation().name().equals("ORPHAN"))
                .payload(payload)
                .artifactRefs(artifactRefs)
                .build();
    }

    private Object controlledArguments(ToolInvocationLedgerEntity tool) {
        try {
            JSONObject request = JSON.parseObject(tool.getRequestPayloadJson());
            return request == null ? tool.getRequestSummary() : request.get("arguments");
        } catch (RuntimeException ignored) {
            return tool.getRequestSummary();
        }
    }

    private String observation(ToolInvocationLedgerEntity tool) {
        try {
            JSONObject response = JSON.parseObject(tool.getResponsePayloadJson());
            if (response != null && StringUtils.hasText(response.getString("llmObservation"))) {
                return response.getString("llmObservation");
            }
        } catch (RuntimeException ignored) {
            // 历史 payload 不可读时受控降级为摘要字段。
        }
        return tool.getResponseSummary();
    }

    private String artifactRef(ArtifactLedgerEntity artifact) {
        if (artifact == null) {
            return "";
        }
        if (StringUtils.hasText(artifact.getStorageKey())) {
            return artifact.getStorageKey();
        }
        if (StringUtils.hasText(artifact.getStorageRef())) {
            return artifact.getStorageRef();
        }
        return artifact.getArtifactId();
    }
}
