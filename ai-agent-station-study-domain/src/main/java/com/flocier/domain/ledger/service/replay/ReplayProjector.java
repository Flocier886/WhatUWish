package com.flocier.domain.ledger.service.replay;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.runtime.artifact.ArtifactReplayResolver;
import com.flocier.domain.agent.runtime.artifact.ArtifactReplayResult;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.ledger.model.execution.ExecutionLlmCycle;
import com.flocier.domain.ledger.model.execution.ExecutionRunView;
import com.flocier.domain.ledger.model.execution.ExecutionToolInvocation;
import com.flocier.domain.ledger.model.replay.ReplayEvent;
import com.flocier.domain.ledger.model.replay.ReplayEventType;
import com.flocier.domain.ledger.model.replay.ReplayFactBundle;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 将执行结构投影为有序展示事件，整个过程只读。 */
@Component
@RequiredArgsConstructor
public class ReplayProjector {
    private final ToolReplayProjectorRegistry toolProjectorRegistry;
    private final ArtifactReplayResolver artifactReplayResolver;

    public ReplayFactBundle project(ExecutionRunView view) {
        RunLedgerEntity run = view.getRun();
        List<ReplayEvent> events = new ArrayList<>();
        int[] sequence = {0};
        List<ArtifactLedgerEntity> allArtifacts = new ArrayList<>(view.getUnassociatedArtifacts());
        for (ExecutionLlmCycle cycle : view.getLlmCycles()) {
            events.add(projectLlm(cycle.getLlmInvocation(), ++sequence[0]));
            for (ExecutionToolInvocation tool : cycle.getToolInvocations()) {
                events.add(toolProjectorRegistry.resolve(tool.getToolInvocation().getToolName()).project(tool, ++sequence[0]));
                allArtifacts.addAll(tool.getArtifacts());
                tool.getArtifacts().stream().filter(this::isReplayVisible)
                        .forEach(artifact -> events.add(projectArtifact(artifact, tool, ++sequence[0])));
            }
        }
        for (ExecutionToolInvocation tool : view.getOrphanToolInvocations()) {
            events.add(toolProjectorRegistry.resolve(tool.getToolInvocation().getToolName()).project(tool, ++sequence[0]));
            allArtifacts.addAll(tool.getArtifacts());
            tool.getArtifacts().stream().filter(this::isReplayVisible)
                    .forEach(artifact -> events.add(projectArtifact(artifact, tool, ++sequence[0])));
        }
        view.getUnassociatedArtifacts().stream().filter(this::isReplayVisible)
                .forEach(artifact -> events.add(projectArtifact(artifact, null, ++sequence[0])));
        appendTerminalEvents(events, run, allArtifacts, sequence);
        return ReplayFactBundle.builder().sessionId(run.getSessionId()).runId(run.getRunId()).events(List.copyOf(events)).build();
    }

    private ReplayEvent projectLlm(LlmInvocationLedgerEntity llm, int sequence) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("model", llm.getModel());
        payload.put("scene", llm.getScene());
        payload.put("text", llmText(llm));
        return ReplayEvent.builder().eventId("llm:" + llm.getLlmInvocationId()).sequence(sequence)
                .type(ReplayEventType.LLM_RESPONSE).occurredAt(llm.getFinishedAt() == null ? llm.getStartedAt() : llm.getFinishedAt())
                .runId(llm.getRunId()).llmInvocationId(llm.getLlmInvocationId()).payload(payload).artifactRefs(List.of()).build();
    }

    private ReplayEvent projectArtifact(ArtifactLedgerEntity artifact, ExecutionToolInvocation tool, int sequence) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("name", firstNonBlank(artifact.getFileName(), artifact.getArtifactName()));
        payload.put("type", artifact.getArtifactType());
        payload.put("summary", artifact.getContentSummary());
        payload.put("storageRef", firstNonBlank(artifact.getStorageKey(), artifact.getStorageRef(), artifact.getDownloadUrl(), artifact.getPreviewUrl()));
        return ReplayEvent.builder().eventId("artifact:" + artifact.getArtifactId()).sequence(sequence)
                .type(ReplayEventType.ARTIFACT).occurredAt(artifact.getCreatedAt()).runId(artifact.getRunId())
                .llmInvocationId(tool == null ? null : tool.getParentLlmInvocationId())
                .toolInvocationId(tool == null ? null : tool.getToolInvocation().getToolInvocationId())
                .artifactId(artifact.getArtifactId()).payload(payload)
                .artifactRefs(List.of(firstNonBlank(artifact.getStorageKey(), artifact.getStorageRef(), artifact.getArtifactId()))).build();
    }

    private void appendTerminalEvents(List<ReplayEvent> events, RunLedgerEntity run,
                                      List<ArtifactLedgerEntity> artifacts, int[] sequence) {
        ArtifactReplayResult result = artifactReplayResolver.resolve(run.getSummary(), artifacts);
        if ("FAILED".equalsIgnoreCase(run.getStatus())) {
            Map<String, Object> failure = new LinkedHashMap<>();
            failure.put("status", run.getStatus());
            failure.put("errorCode", run.getErrorCode());
            failure.put("errorMessage", run.getErrorMessage());
            events.add(ReplayEvent.builder().eventId("failure:" + run.getRunId()).sequence(++sequence[0])
                    .type(ReplayEventType.RUN_FAILURE).occurredAt(run.getFinishedAt()).runId(run.getRunId())
                    .fallback(!StringUtils.hasText(run.getErrorMessage())).payload(failure).artifactRefs(List.of()).build());
        }
        String finalText = firstNonBlank(result.getSummaryText(), run.getSummary(), run.getErrorMessage(), "该次执行未产生可读最终结论");
        Map<String, Object> finalPayload = new LinkedHashMap<>();
        finalPayload.put("summary", finalText);
        finalPayload.put("artifactSelection", result.isExplicitSelection() ? "explicit" : "fallback");
        events.add(ReplayEvent.builder().eventId("final:" + run.getRunId()).sequence(++sequence[0])
                .type(ReplayEventType.FINAL_RESULT).occurredAt(run.getFinishedAt()).runId(run.getRunId())
                .fallback(!StringUtils.hasText(run.getSummary())).payload(finalPayload)
                .artifactRefs(result.getArtifactRefs()).build());
    }

    private String llmText(LlmInvocationLedgerEntity llm) {
        try {
            JSONObject response = JSON.parseObject(llm.getResponsePayloadJson());
            String text = response == null ? null : response.getString("text");
            return StringUtils.hasText(text) ? text : llm.getResponseSummary();
        } catch (RuntimeException ignored) {
            return llm.getResponseSummary();
        }
    }

    private boolean isReplayVisible(ArtifactLedgerEntity artifact) {
        return artifact != null
                && "visible".equalsIgnoreCase(artifact.getVisibility())
                && StringUtils.hasText(firstNonBlank(artifact.getStorageKey(), artifact.getStorageRef(),
                artifact.getDownloadUrl(), artifact.getPreviewUrl()));
    }

    private String firstNonBlank(String... values) {
        if (values != null) for (String value : values) if (StringUtils.hasText(value)) return value;
        return "";
    }
}
