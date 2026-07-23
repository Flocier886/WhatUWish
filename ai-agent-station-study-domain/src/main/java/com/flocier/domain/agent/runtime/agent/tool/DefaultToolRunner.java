package com.flocier.domain.agent.runtime.agent.tool;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeLedgerRecorder;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeCollector;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeFormatter;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeSource;
import com.flocier.domain.agent.runtime.agent.tool.impl.McpToolAdapter;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolAdapter;
import com.flocier.domain.agent.runtime.skill.SkillExecutionResult;
import com.flocier.domain.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.ledger.service.LedgerFactService;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 默认工具执行器。
 * 这里只负责工具查找、执行、结果归一化、耗时统计和 ledger 分发，
 * 不再承担普通工具成功/失败语义的统一“脑补”职责。
 */
@Slf4j
@Component
public class DefaultToolRunner implements ToolRunner {

    @Resource
    private LedgerFactService ledgerFactService;

    @Resource
    private ArtifactRuntimeLedgerRecorder artifactRuntimeLedgerRecorder;
    @Resource
    private ArtifactRuntimeCollector artifactRuntimeCollector;
    @Resource
    private ArtifactRuntimeFormatter artifactRuntimeFormatter;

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
            ToolExecutionResult result = buildInfrastructureFailureResult(
                    request,
                    startedAt,
                    "tool_not_found",
                    e.getMessage(),
                    "当前运行时未找到工具 " + request.getToolName() + "，请改用其他已注册工具。"
            );
            recordAndLogFailure(context, request, result, e, false);
            return result;
        }

        try {
            Object payload = tool.execute(request, context);
            Instant finishedAt = Instant.now();
            ToolPayloadView payloadView = normalizePayload(tool.name(), payload);
            ToolExecutionResult result = ToolExecutionResult.builder()
                    .toolName(tool.name())
                    .toolCallId(request.getToolCallId())
                    .sourceType(resolveSourceType(tool, request))
                    .success(payloadView.success())
                    .status(resolveStatus(payloadView))
                    .errorCode(payloadView.errorCode())
                    .errorMessage(payloadView.errorMessage())
                    .arguments(copyMap(request.getArguments()))
                    .metadata(copyMap(request.getMetadata()))
                    .outputText(payloadView.toolResult())
                    .outputData(payloadView.structuredOutput())
                    .llmObservation(payloadView.llmObservation())
                    .structuredOutput(payloadView.structuredOutput())
                    .ledgerFacts(copyLedgerFacts(payloadView.ledgerFacts()))
                    .rawPayload(payloadView.rawPayload())
                    .startedAt(startedAt)
                    .finishedAt(finishedAt)
                    .durationMs(Duration.between(startedAt, finishedAt).toMillis())
                    .artifactRefs(copyArtifactRefs(payloadView.artifactRefs()))
                    .attributes(new LinkedHashMap<>())
                    .build();
            enrichSkillAttributes(payload, result);
            registerArtifactsAndEnrichObservation(context, request, result);
            log.info("tool run finished, toolName={}, toolCallId={}, requestId={}, runId={}, success={}, status={}, durationMs={}, observation={}",
                    result.getToolName(),
                    result.getToolCallId(),
                    request.getRequestId(),
                    context == null ? null : context.getAttribute("runId"),
                    result.isSuccess(),
                    result.getStatus(),
                    result.getDurationMs(),
                    preview(result.getPreferredObservationText()));
            ToolInvocationLedgerEntity toolInvocation = recordToolCall(context, request, result);
            recordArtifacts(context, request, result, toolInvocation);
            return result;
        } catch (Exception e) {
            ToolExecutionResult result = buildInfrastructureFailureResult(
                    request,
                    startedAt,
                    "tool_execute_error",
                    e.getMessage(),
                    "工具 " + request.getToolName() + " 执行异常：" + safe(e.getMessage())
            );
            recordAndLogFailure(context, request, result, e, true);
            return result;
        }
    }

    private void recordAndLogFailure(AgentContext context,
                                     ToolInvokeRequest request,
                                     ToolExecutionResult result,
                                     Exception exception,
                                     boolean includeStackTrace) {
        if (includeStackTrace) {
            log.error("tool run failed, toolName={}, toolCallId={}, requestId={}, runId={}, durationMs={}, error={}",
                    result.getToolName(),
                    result.getToolCallId(),
                    request.getRequestId(),
                    context == null ? null : context.getAttribute("runId"),
                    result.getDurationMs(),
                    exception == null ? null : exception.getMessage(),
                    exception);
        } else {
            log.warn("tool run failed before execute, toolName={}, toolCallId={}, requestId={}, runId={}, observation={}",
                    request.getToolName(),
                    request.getToolCallId(),
                    request.getRequestId(),
                    context == null ? null : context.getAttribute("runId"),
                    preview(result.getPreferredObservationText()));
        }
        recordToolCall(context, request, result);
    }

    private ToolInvocationLedgerEntity recordToolCall(AgentContext context, ToolInvokeRequest request, ToolExecutionResult result) {
        if (ledgerFactService != null) {
            return ledgerFactService.recordToolCall(context, request, result);
        }
        return null;
    }

    private void recordArtifacts(AgentContext context,
                                 ToolInvokeRequest request,
                                 ToolExecutionResult result,
                                 ToolInvocationLedgerEntity toolInvocation) {
        if (artifactRuntimeLedgerRecorder != null) {
            artifactRuntimeLedgerRecorder.recordToolArtifacts(context, request, result, toolInvocation);
        }
    }

    /**
     * 先把工具已明确声明的真实文件登记到本次 run 的 registry，
     * 再将可见摘要写入 observation。之后 ledger 记录的内容就是 LLM 实际可见内容。
     */
    private void registerArtifactsAndEnrichObservation(AgentContext context,
                                                       ToolInvokeRequest request,
                                                       ToolExecutionResult result) {
        if (context == null || artifactRuntimeCollector == null || artifactRuntimeFormatter == null) {
            return;
        }
        ArtifactRuntimeSource source = ArtifactRuntimeSource.from(context, request, result == null ? null : result.getToolName());
        context.requireArtifactRuntimeRegistry().registerAll(source, artifactRuntimeCollector.collect(request, result, context));
        result.setLlmObservation(artifactRuntimeFormatter.appendToolArtifactSummary(
                result.getLlmObservation(), context.requireArtifactRuntimeRegistry().findByToolCallId(source.getToolCallId())));
    }

    /**
     * 这里只处理运行时基础设施失败，不处理具体业务工具的语义失败。
     */
    private ToolExecutionResult buildInfrastructureFailureResult(ToolInvokeRequest request,
                                                                 Instant startedAt,
                                                                 String errorCode,
                                                                 String errorMessage,
                                                                 String llmObservation) {
        Instant finishedAt = Instant.now();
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
                .outputText(errorMessage)
                .llmObservation(llmObservation)
                .structuredOutput(Map.of(
                        "toolName", request.getToolName(),
                        "errorCode", errorCode,
                        "errorMessage", errorMessage
                ))
                .ledgerFacts(List.of(Map.of(
                        "factType", "tool_runtime_failure",
                        "toolName", request.getToolName(),
                        "errorCode", errorCode,
                        "errorMessage", errorMessage
                )))
                .startedAt(startedAt)
                .finishedAt(finishedAt)
                .durationMs(Duration.between(startedAt, finishedAt).toMillis())
                .artifactRefs(List.of())
                .attributes(new LinkedHashMap<>())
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
        if ("skill_execute_tool".equals(tool.name()) || "skill_tool".equals(tool.name())) {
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

    private List<String> copyArtifactRefs(List<String> artifactRefs) {
        if (artifactRefs == null || artifactRefs.isEmpty()) {
            return List.of();
        }
        return List.copyOf(artifactRefs);
    }

    private List<Map<String, Object>> copyLedgerFacts(List<Map<String, Object>> ledgerFacts) {
        if (ledgerFacts == null || ledgerFacts.isEmpty()) {
            return List.of();
        }
        List<Map<String, Object>> copied = new java.util.ArrayList<>();
        for (Map<String, Object> item : ledgerFacts) {
            if (item == null || item.isEmpty()) {
                continue;
            }
            copied.add(new LinkedHashMap<>(item));
        }
        return copied;
    }

    private ToolPayloadView normalizePayload(String toolName, Object payload) {
        if (payload instanceof ToolResultPayload resultPayload) {
            return fromToolPayload(toolName, resultPayload);
        }
        if (payload instanceof SkillExecutionResult skillResult) {
            return fromSkillResult(skillResult);
        }
        return fromLegacyPayload(payload);
    }

    private ToolPayloadView fromToolPayload(String toolName, ToolResultPayload payload) {
        String llmObservation = firstNonBlank(
                payload.getLlmObservation(),
                payload.getToolResult(),
                payload.getErrorMessage()
        );
        Object structuredOutput = payload.getStructuredOutput() == null
                ? Map.of()
                : payload.getStructuredOutput();
        Object rawPayload = payload.getRawPayload() == null ? payload : payload.getRawPayload();
        return new ToolPayloadView(
                payload.isSuccess(),
                resolveStatus(payload.getStatus(), payload.isSuccess()),
                payload.getErrorCode(),
                payload.getErrorMessage(),
                payload.getToolResult(),
                llmObservation,
                structuredOutput,
                payload.getLedgerFacts(),
                payload.getArtifactRefs(),
                rawPayload
        );
    }

    private ToolPayloadView fromSkillResult(SkillExecutionResult skillResult) {
        Map<String, Object> rawPayload = new LinkedHashMap<>();
        rawPayload.put("type", "skill");
        rawPayload.put("skillName", skillResult.getSkillName());
        rawPayload.put("skillExecutionId", skillResult.getSkillExecutionId());
        rawPayload.put("status", skillResult.getStatus());
        rawPayload.put("summary", skillResult.getSummary());
        rawPayload.put("usedTools", skillResult.getUsedTools());
        rawPayload.put("artifactRefs", skillResult.getArtifactRefs());
        rawPayload.put("structuredOutput", skillResult.getStructuredOutput());
        rawPayload.put("ledgerFacts", skillResult.getLedgerFacts());
        rawPayload.put("finalAnswer", skillResult.getFinalAnswer());
        return new ToolPayloadView(
                skillResult.isSuccess(),
                resolveStatus(skillResult.getStatus(), skillResult.isSuccess()),
                skillResult.getErrorCode(),
                skillResult.getErrorMessage(),
                firstNonBlank(skillResult.getFinalAnswer(), skillResult.getSummary()),
                firstNonBlank(skillResult.getLlmObservation(), skillResult.getFinalAnswer(), skillResult.getSummary()),
                skillResult.getStructuredOutput() == null ? Map.of() : new LinkedHashMap<>(skillResult.getStructuredOutput()),
                skillResult.getLedgerFacts(),
                skillResult.getArtifactRefs(),
                rawPayload
        );
    }

    /**
     * 兼容层只做最小映射，不再给普通工具附加特化业务语义。
     */
    private ToolPayloadView fromLegacyPayload(Object payload) {
        String toolResult = toText(payload);
        Object structuredOutput = payload instanceof String ? Map.of("value", payload) : payload;
        return new ToolPayloadView(
                true,
                "success",
                null,
                null,
                toolResult,
                toolResult,
                structuredOutput,
                List.of(),
                List.of(),
                payload
        );
    }

    private void enrichSkillAttributes(Object payload, ToolExecutionResult result) {
        if (!(payload instanceof SkillExecutionResult skillResult) || result == null) {
            return;
        }
        // Skill 作为特殊工具执行时，会把子空间上下文带回主链路，便于 ledger 和后续分析复用。
        result.putAttribute("skillName", skillResult.getSkillName());
        result.putAttribute("skillExecutionId", skillResult.getSkillExecutionId());
        result.putAttribute("skillResultSummary", skillResult.getSkillResultSummary());
        result.putAttribute("usedTools", skillResult.getUsedTools());
    }

    private String resolveStatus(ToolPayloadView payloadView) {
        return resolveStatus(payloadView.status(), payloadView.success());
    }

    private String resolveStatus(String explicitStatus, boolean success) {
        if (StringUtils.hasText(explicitStatus)) {
            return explicitStatus.trim();
        }
        return success ? "success" : "failed";
    }

    private String toText(Object payload) {
        if (payload == null) {
            return "";
        }
        if (payload instanceof String text) {
            return text;
        }
        try {
            return JSON.toJSONString(payload);
        } catch (Exception ignored) {
            return String.valueOf(payload);
        }
    }

    private String firstNonBlank(String... values) {
        if (values == null) {
            return "";
        }
        for (String value : values) {
            if (StringUtils.hasText(value)) {
                return value;
            }
        }
        return "";
    }

    private String safe(String text) {
        return text == null ? "" : text;
    }

    private String preview(String text) {
        if (text == null) {
            return "";
        }
        String normalized = text.replace('\n', ' ').replace('\r', ' ').trim();
        return normalized.length() <= 200 ? normalized : normalized.substring(0, 200) + "...";
    }

    private record ToolPayloadView(boolean success,
                                   String status,
                                   String errorCode,
                                   String errorMessage,
                                   String toolResult,
                                   String llmObservation,
                                   Object structuredOutput,
                                   List<Map<String, Object>> ledgerFacts,
                                   List<String> artifactRefs,
                                   Object rawPayload) {
    }
}
