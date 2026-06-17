package com.flocier.domain.agent.runtime.agent.tool;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.impl.McpToolAdapter;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolAdapter;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.impl.SkillExecuteTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.SkillTool;
import com.flocier.domain.agent.runtime.skill.SkillExecutionResult;
import com.flocier.domain.ledger.service.LedgerFactService;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;

@Slf4j
@Component
public class DefaultToolRunner implements ToolRunner {

    @Resource
    private LedgerFactService ledgerFactService;

    @Override
    public ToolExecutionResult run(ToolCollection toolCollection, ToolInvokeRequest request, AgentContext context) {
        Instant startedAt = Instant.now();
        log.info("tool run start, toolName={}, toolCallId={}, requestId={}, sessionId={}, runId={}, step={}, arguments={}",
                request.getToolName(),
                request.getToolCallId(),
                request.getRequestId(),
                request.getSessionId(),
                context == null ? null : context.getAttribute("runId"),
                request.getStep(),
                request.getArguments());
        BaseTool tool;
        try {
            tool = toolCollection.getRequired(request.getToolName());
        } catch (Exception e) {
            log.warn("tool run failed before execute, toolName={}, toolCallId={}, reason=tool_not_found", request.getToolName(), request.getToolCallId());
            return failureResult(request, startedAt, "tool_not_found", e.getMessage(), null);
        }

        try {
            Object payload = tool.execute(request, context);
            Instant finishedAt = Instant.now();
            ToolPayloadView payloadView = normalizePayload(payload);
            ToolExecutionResult result = ToolExecutionResult.builder()
                    .toolName(tool.name())
                    .toolCallId(request.getToolCallId())
                    .sourceType(resolveSourceType(tool, request))
                    .success(payloadView.success())
                    .status(payloadView.success() ? "success" : "failed")
                    .errorCode(payloadView.errorCode())
                    .errorMessage(payloadView.errorMessage())
                    .arguments(copyMap(request.getArguments()))
                    .metadata(copyMap(request.getMetadata()))
                    .outputText(payloadView.outputText())
                    .outputData(payloadView.outputData())
                    .rawPayload(payloadView.rawPayload())
                    .startedAt(startedAt)
                    .finishedAt(finishedAt)
                    .durationMs(Duration.between(startedAt, finishedAt).toMillis())
                    .artifactRefs(resolveArtifactRefs(payload))
                    .attributes(new LinkedHashMap<>())
                    .build();
            enrichSkillAttributes(payload, result);
            log.info("tool run finished, toolName={}, toolCallId={}, requestId={}, runId={}, success=true, durationMs={}, outputPreview={}",
                    result.getToolName(),
                    result.getToolCallId(),
                    request.getRequestId(),
                    context == null ? null : context.getAttribute("runId"),
                    result.getDurationMs(),
                    preview(result.getOutputText()));
            if (ledgerFactService != null) {
                ledgerFactService.recordToolCall(context, request, result);
            }
            return result;
        } catch (Exception e) {
            ToolExecutionResult result = failureResult(request, startedAt, "tool_execute_error", e.getMessage(), e);
            log.error("tool run failed, toolName={}, toolCallId={}, requestId={}, runId={}, durationMs={}, error={}",
                    result.getToolName(),
                    result.getToolCallId(),
                    request.getRequestId(),
                    context == null ? null : context.getAttribute("runId"),
                    result.getDurationMs(),
                    e.getMessage(),
                    e);
            if (ledgerFactService != null) {
                ledgerFactService.recordToolCall(context, request, result);
            }
            return result;
        }
    }

    private ToolExecutionResult failureResult(ToolInvokeRequest request,
                                              Instant startedAt,
                                              String errorCode,
                                              String errorMessage,
                                              Exception exception) {
        Instant finishedAt = Instant.now();
        Map<String, Object> attributes = new LinkedHashMap<>();
        if (exception != null) {
            attributes.put("exceptionType", exception.getClass().getName());
        }
        return ToolExecutionResult.builder()
                .toolName(request.getToolName())
                .toolCallId(request.getToolCallId())
                .sourceType(request.getSourceHint())
                .success(false)
                .status("failed")
                .errorCode(errorCode)
                .errorMessage(errorMessage)
                .arguments(copyMap(request.getArguments()))
                .metadata(copyMap(request.getMetadata()))
                .startedAt(startedAt)
                .finishedAt(finishedAt)
                .durationMs(Duration.between(startedAt, finishedAt).toMillis())
                .attributes(attributes)
                .build();
    }

    private String resolveSourceType(BaseTool tool, ToolInvokeRequest request) {
        if (request.getSourceHint() != null && !request.getSourceHint().isBlank()) {
            return request.getSourceHint();
        }
        if (tool instanceof PythonToolAdapter) {
            return "python";
        }
        if (tool instanceof McpToolAdapter) {
            return "mcp";
        }
        if (tool instanceof SkillTool || tool instanceof SkillExecuteTool) {
            return "skill";
        }
        return "java";
    }

    private Map<String, Object> copyMap(Map<String, Object> source) {
        if (source == null || source.isEmpty()) {
            return new LinkedHashMap<>();
        }
        return new LinkedHashMap<>(source);
    }

    private ToolPayloadView normalizePayload(Object payload) {
        if (payload instanceof PythonToolResultPayload pythonPayload) {
            return new ToolPayloadView(
                    pythonPayload.isSuccess(),
                    pythonPayload.getErrorCode(),
                    pythonPayload.getErrorMessage(),
                    pythonPayload.getLlmObservation() == null ? "" : pythonPayload.getLlmObservation(),
                    pythonPayload.getStructured(),
                    pythonPayload.getRawPayload()
            );
        }
        if (payload instanceof SkillExecutionResult skillResult) {
            Map<String, Object> rawPayload = new LinkedHashMap<>();
            rawPayload.put("type", "skill");
            rawPayload.put("skillName", skillResult.getSkillName());
            rawPayload.put("skillExecutionId", skillResult.getSkillExecutionId());
            rawPayload.put("status", skillResult.getStatus());
            rawPayload.put("summary", skillResult.getSummary());
            rawPayload.put("usedTools", skillResult.getUsedTools());
            rawPayload.put("artifactRefs", skillResult.getArtifactRefs());
            rawPayload.put("structuredOutput", skillResult.getStructuredOutput());
            return new ToolPayloadView(
                    skillResult.isSuccess(),
                    skillResult.getErrorCode(),
                    skillResult.getErrorMessage(),
                    skillResult.getFinalAnswer() == null ? "" : skillResult.getFinalAnswer(),
                    skillResult.getStructuredOutput(),
                    rawPayload
            );
        }
        return new ToolPayloadView(
                true,
                null,
                null,
                payload == null ? "" : String.valueOf(payload),
                payload,
                payload
        );
    }

    private List<String> resolveArtifactRefs(Object payload) {
        if (payload instanceof PythonToolResultPayload pythonPayload && pythonPayload.getArtifacts() != null) {
            return pythonPayload.getArtifacts().stream()
                    .map(item -> item == null ? null : item.get("path"))
                    .filter(java.util.Objects::nonNull)
                    .map(String::valueOf)
                    .toList();
        }
        if (payload instanceof SkillExecutionResult skillResult) {
            return skillResult.getArtifactRefs() == null ? List.of() : List.copyOf(skillResult.getArtifactRefs());
        }
        return List.of();
    }

    private void enrichSkillAttributes(Object payload, ToolExecutionResult result) {
        if (!(payload instanceof SkillExecutionResult skillResult) || result == null) {
            return;
        }
        result.getAttributes().put("skillName", skillResult.getSkillName());
        result.getAttributes().put("skillExecutionId", skillResult.getSkillExecutionId());
        result.getAttributes().put("skillResultSummary", skillResult.getSkillResultSummary());
        result.getAttributes().put("usedTools", skillResult.getUsedTools());
    }

    private String preview(String text) {
        if (text == null) {
            return "";
        }
        String normalized = text.replace('\n', ' ').replace('\r', ' ').trim();
        return normalized.length() <= 200 ? normalized : normalized.substring(0, 200) + "...";
    }

    private record ToolPayloadView(boolean success,
                                   String errorCode,
                                   String errorMessage,
                                   String outputText,
                                   Object outputData,
                                   Object rawPayload) {
    }
}
