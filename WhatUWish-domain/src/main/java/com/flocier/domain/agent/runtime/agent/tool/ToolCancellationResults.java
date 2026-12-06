package com.flocier.domain.agent.runtime.agent.tool;

import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 取消工具调用时的稳定结果；不携带工具参数正文或异常 message。 */
public final class ToolCancellationResults {

    private ToolCancellationResults() {
    }

    public static ToolExecutionResult cancelled(ToolInvokeRequest request, Instant startedAt) {
        Instant finishedAt = Instant.now();
        String toolName = request == null ? null : request.getToolName();
        return ToolExecutionResult.builder()
                .toolName(toolName)
                .toolCallId(request == null ? null : request.getToolCallId())
                .sourceType(request == null ? null : request.getSourceHint())
                .success(false)
                .status("cancelled")
                .errorCode("RUN_CANCELLED")
                .errorMessage("用户已停止运行")
                .arguments(request == null || request.getArguments() == null
                        ? new LinkedHashMap<>() : new LinkedHashMap<>(request.getArguments()))
                .metadata(request == null || request.getMetadata() == null
                        ? new LinkedHashMap<>() : new LinkedHashMap<>(request.getMetadata()))
                .outputText("已取消，未执行。")
                .llmObservation(ToolFailureObservation.format("RUN_CANCELLED", "用户已停止运行。",
                        "工具 " + toolName + " 已取消，未执行。"))
                .structuredOutput(Map.of("toolName", String.valueOf(toolName), "status", "CANCELLED"))
                .ledgerFacts(List.of())
                .artifactRefs(List.of())
                .artifactDescriptors(List.of())
                .attributes(new LinkedHashMap<>())
                .startedAt(startedAt == null ? finishedAt : startedAt)
                .finishedAt(finishedAt)
                .durationMs(startedAt == null ? 0L : Duration.between(startedAt, finishedAt).toMillis())
                .build();
    }
}
