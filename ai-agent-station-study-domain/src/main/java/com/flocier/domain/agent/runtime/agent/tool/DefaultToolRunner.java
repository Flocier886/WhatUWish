package com.flocier.domain.agent.runtime.agent.tool;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.impl.McpToolAdapter;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolAdapter;
import com.flocier.domain.ledger.service.LedgerFactService;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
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
            ToolExecutionResult result = ToolExecutionResult.builder()
                    .toolName(tool.name())
                    .toolCallId(request.getToolCallId())
                    .sourceType(resolveSourceType(tool, request))
                    .success(true)
                    .status("success")
                    .arguments(copyMap(request.getArguments()))
                    .metadata(copyMap(request.getMetadata()))
                    .outputText(payload == null ? "" : String.valueOf(payload))
                    .outputData(payload)
                    .rawPayload(payload)
                    .startedAt(startedAt)
                    .finishedAt(finishedAt)
                    .durationMs(Duration.between(startedAt, finishedAt).toMillis())
                    .attributes(new LinkedHashMap<>())
                    .build();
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
        return "java";
    }

    private Map<String, Object> copyMap(Map<String, Object> source) {
        if (source == null || source.isEmpty()) {
            return new LinkedHashMap<>();
        }
        return new LinkedHashMap<>(source);
    }

    private String preview(String text) {
        if (text == null) {
            return "";
        }
        String normalized = text.replace('\n', ' ').replace('\r', ' ').trim();
        return normalized.length() <= 200 ? normalized : normalized.substring(0, 200) + "...";
    }
}
