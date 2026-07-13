package com.flocier.domain.ledger.service;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.llm.message.LlmRequest;
import com.flocier.domain.agent.runtime.llm.response.LlmResponse;
import com.flocier.domain.agent.runtime.llm.response.LlmUsage;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.domain.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.ledger.adapter.repository.ILlmInvocationLedgerRepository;
import com.flocier.domain.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.ledger.adapter.repository.IToolInvocationLedgerRepository;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.ledger.model.vo.SessionLedgerStatus;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

@Slf4j
@Service
@RequiredArgsConstructor
public class LedgerRecordingService {

    /** Run 主账本仓储。 */
    private final ISessionLedgerRepository sessionLedgerRepository;
    private final IRunLedgerRepository runLedgerRepository;
    /** LLM 调用账本仓储。 */
    private final ILlmInvocationLedgerRepository llmInvocationLedgerRepository;
    /** Tool 调用账本仓储。 */
    private final IToolInvocationLedgerRepository toolInvocationLedgerRepository;
    /** 产物账本仓储。 */
    private final IArtifactLedgerRepository artifactLedgerRepository;

    /** 记录一次执行开始。 */
    public void recordRunStarted(AgentContext context, String agentId, String triggerSource) {
        String runId = resolveRunId(context);
        String sessionId = context == null ? null : context.getSessionId();
        String requestId = context == null ? null : context.getRequestId();
        String traceId = resolveTraceId(context, requestId, sessionId);
        String idempotencyKey = String.join(":", "run", "start", defaultString(runId));
        if (runLedgerRepository.findByIdempotencyKey(idempotencyKey).isPresent()) {
            log.info("ledger run start skipped, runId={}, requestId={}, reason=idempotent", runId, requestId);
            return;
        }
        Instant now = Instant.now();
        touchSessionOnRunStart(sessionId, agentId, requestId, context == null ? null : context.getQuery(), now);
        log.info("ledger run start record, agentId={}, triggerSource={}, sessionId={}, runId={}, requestId={}, traceId={}",
                agentId,
                triggerSource,
                sessionId,
                runId,
                requestId,
                traceId);
        runLedgerRepository.save(RunLedgerEntity.builder()
                .runId(runId)
                .sessionId(sessionId)
                .requestId(requestId)
                .traceId(traceId)
                .agentId(agentId)
                .triggerSource(triggerSource)
                .status("RUNNING")
                .startedAt(now)
                .idempotencyKey(idempotencyKey)
                .createdAt(now)
                .updatedAt(now)
                .ext(copyAttributes(context))
                .build());
    }

    /** 记录一次执行结束，并回填最终状态和摘要。 */
    public void recordRunFinished(AgentContext context, String status, String summary, String errorCode, String errorMessage) {
        String runId = resolveRunId(context);
        String sessionId = context == null ? null : context.getSessionId();
        String requestId = context == null ? null : context.getRequestId();
        String traceId = resolveTraceId(context, requestId, sessionId);
        log.info("ledger run finish record, sessionId={}, runId={}, requestId={}, traceId={}, status={}, errorCode={}, summaryPreview={}",
                sessionId,
                runId,
                requestId,
                traceId,
                status,
                errorCode,
                shorten(summary));
        RunLedgerEntity entity = runLedgerRepository.findByRunId(runId)
                .orElseGet(() -> RunLedgerEntity.builder()
                        .runId(runId)
                        .sessionId(sessionId)
                        .requestId(requestId)
                        .traceId(traceId)
                        .startedAt(Instant.now())
                        .createdAt(Instant.now())
                        .build());
        entity.setStatus(StringUtils.defaultIfBlank(status, "COMPLETED"));
        entity.setSummary(summary);
        entity.setErrorCode(errorCode);
        entity.setErrorMessage(errorMessage);
        entity.setFinishedAt(Instant.now());
        entity.setUpdatedAt(Instant.now());
        entity.setExt(copyAttributes(context));
        runLedgerRepository.update(entity);
        touchSessionOnRunFinish(sessionId, requestId, status, summary, Instant.now());
    }

    /** 记录一次 LLM 调用事实，并生成对应的 LLM 产物摘要。 */
    public void recordLlmCall(LlmRequest request, LlmResponse response) {
        Map<String, Object> attributes = request == null || request.getAttributes() == null ? Map.of() : request.getAttributes();
        String requestId = stringAttr(attributes, "requestId");
        String sessionId = stringAttr(attributes, "sessionId");
        String traceId = firstNonBlank(stringAttr(attributes, "traceId"), requestId, sessionId, UUID.randomUUID().toString());
        String runId = resolveRunId(stringAttr(attributes, "runId"), requestId, sessionId, traceId);
        String scene = stringAttr(attributes, "scene");
        String llmCallId = firstNonBlank(
                stringAttr(attributes, "llmCallId"),
                stringAttr(attributes, "callId"),
                stringAttr(attributes, "responseId")
        );
        ensureRunExists(runId, sessionId, requestId, traceId, stringAttr(attributes, "agentId"), "llm");
        String idempotencyKey = buildLlmIdempotencyKey(request, attributes, traceId, requestId, scene, llmCallId);
        if (llmInvocationLedgerRepository.findByIdempotencyKey(idempotencyKey).isPresent()) {
            log.info("ledger llm record skipped, runId={}, requestId={}, traceId={}, scene={}, reason=idempotent",
                    runId, requestId, traceId, scene);
            return;
        }

        Instant now = Instant.now();
        LlmUsage usage = response == null ? null : response.getUsage();
        log.info("ledger llm record, sessionId={}, runId={}, requestId={}, traceId={}, scene={}, model={}, provider={}, step={}, totalTokens={}",
                sessionId,
                runId,
                requestId,
                traceId,
                scene,
                response == null ? null : response.getModel(),
                response == null ? null : response.getProvider(),
                intAttr(attributes, "step"),
                usage == null ? null : usage.getTotalTokens());
        llmInvocationLedgerRepository.save(LlmInvocationLedgerEntity.builder()
                .llmInvocationId(UUID.randomUUID().toString())
                .runId(runId)
                .sessionId(sessionId)
                .requestId(requestId)
                .traceId(traceId)
                .stepNo(intAttr(attributes, "step"))
                .provider(response == null ? null : response.getProvider())
                .model(response == null ? null : response.getModel())
                .scene(scene)
                .requestSummary(buildMessageSummary(request))
                .responseSummary(shorten(response == null ? null : response.getText()))
                .inputTokens(usage == null ? null : usage.getPromptTokens())
                .outputTokens(usage == null ? null : usage.getCompletionTokens())
                .totalTokens(usage == null ? null : usage.getTotalTokens())
                .status("RECORDED")
                .startedAt(now)
                .finishedAt(now)
                .idempotencyKey(idempotencyKey)
                .createdAt(now)
                .updatedAt(now)
                .ext(buildLlmExt(attributes, llmCallId))
                .build());

        recordArtifact(ArtifactLedgerEntity.builder()
                .artifactId(UUID.randomUUID().toString())
                .runId(runId)
                .sessionId(sessionId)
                .requestId(requestId)
                .traceId(traceId)
                .sourceType("llm")
                .sourceId(firstNonBlank(llmCallId, requestId))
                .artifactType("llm_response")
                .artifactName(defaultString(scene) + "_response")
                .storageType("inline_summary")
                .storageRef(response == null ? null : response.getModel())
                .contentSummary(shorten(response == null ? null : response.getText()))
                .mimeType("text/plain")
                .idempotencyKey(buildLlmArtifactIdempotencyKey(traceId, requestId, scene, llmCallId, intAttr(attributes, "step")))
                .createdAt(now)
                .updatedAt(now)
                .ext(buildLlmExt(attributes, llmCallId))
                .build());
    }

    /** 记录一次 Tool 调用事实，并生成对应的 Tool 产物摘要。 */
    public void recordToolCall(AgentContext context, ToolInvokeRequest request, ToolExecutionResult result) {
        String traceId = resolveTraceId(context, request == null ? null : request.getRequestId(), request == null ? null : request.getSessionId());
        String sessionId = firstNonBlank(context == null ? null : context.getSessionId(), request == null ? null : request.getSessionId());
        String requestId = firstNonBlank(context == null ? null : context.getRequestId(), request == null ? null : request.getRequestId());
        String runId = resolveRunId(
                context == null ? null : stringValue(context.getAttribute("runId")),
                requestId,
                sessionId,
                traceId
        );
        String toolCallId = request == null ? null : request.getToolCallId();
        ensureRunExists(runId, sessionId, requestId, traceId, stringAttr(copyAttributes(context), "agentId"), "tool");
        String idempotencyKey = String.join(":",
                "tool",
                defaultString(traceId),
                defaultString(toolCallId),
                String.valueOf(request == null ? null : request.getStep()));
        if (toolInvocationLedgerRepository.findByIdempotencyKey(idempotencyKey).isPresent()) {
            log.info("ledger tool record skipped, runId={}, requestId={}, traceId={}, toolCallId={}, reason=idempotent",
                    runId, requestId, traceId, toolCallId);
            return;
        }

        Instant now = Instant.now();
        log.info("ledger tool record, sessionId={}, runId={}, requestId={}, traceId={}, toolCallId={}, toolName={}, step={}, status={}, durationMs={}",
                sessionId,
                runId,
                requestId,
                traceId,
                toolCallId,
                result == null ? null : result.getToolName(),
                context == null ? null : context.getCurrentStep(),
                result == null ? null : result.getStatus(),
                result == null ? null : result.getDurationMs());
        toolInvocationLedgerRepository.save(ToolInvocationLedgerEntity.builder()
                .toolInvocationId(UUID.randomUUID().toString())
                .runId(runId)
                .sessionId(sessionId)
                .requestId(requestId)
                .traceId(traceId)
                .stepNo(context == null ? null : context.getCurrentStep())
                .toolName(result == null ? null : result.getToolName())
                .toolType(result == null ? null : result.getSourceType())
                .requestSummary(shortenJson(request == null ? null : request.getArguments()))
                .responseSummary(result == null ? null : shorten(result.getPreferredObservationText()))
                .latencyMs(result == null ? null : result.getDurationMs())
                .status(result == null ? null : result.getStatus())
                .startedAt(result == null ? now : defaultInstant(result.getStartedAt(), now))
                .finishedAt(result == null ? now : defaultInstant(result.getFinishedAt(), now))
                .errorCode(result == null ? null : result.getErrorCode())
                .errorMessage(result == null ? null : result.getErrorMessage())
                .artifactRef(result == null || result.getArtifactRefs() == null || result.getArtifactRefs().isEmpty()
                        ? null
                        : result.getArtifactRefs().get(0))
                .idempotencyKey(idempotencyKey)
                .createdAt(now)
                .updatedAt(now)
                .ext(buildToolExt(request, result, context))
                .build());

        recordArtifact(ArtifactLedgerEntity.builder()
                .artifactId(UUID.randomUUID().toString())
                .runId(runId)
                .sessionId(sessionId)
                .requestId(requestId)
                .traceId(traceId)
                .sourceType("tool")
                .sourceId(toolCallId)
                .artifactType("tool_result")
                .artifactName(result == null ? null : result.getToolName())
                .storageType("inline_summary")
                .storageRef(result == null ? null : result.getToolName())
                .contentSummary(shorten(result == null ? null : result.getPreferredObservationText()))
                .mimeType("text/plain")
                .idempotencyKey(String.join(":", "artifact", "tool", defaultString(traceId), defaultString(toolCallId)))
                .createdAt(now)
                .updatedAt(now)
                .ext(buildToolExt(request, result, context))
                .build());
    }

    /** 将 tool ask 视为一类特殊的 LLM 调用，统一写入账本。 */
    public void recordToolAsk(ToolAskRequest request, ToolAskResponse response) {
        LlmRequest syntheticRequest = LlmRequest.builder()
                .model(request == null ? null : request.getModel())
                .messages(request == null ? null : request.getMessages())
                .temperature(request == null ? null : request.getTemperature())
                .maxTokens(request == null ? null : request.getMaxTokens())
                .attributes(request == null || request.getAttributes() == null ? Map.of() : request.getAttributes())
                .build();
        LlmResponse syntheticResponse = LlmResponse.builder()
                .model(response == null ? null : response.getModel())
                .provider(response == null ? null : response.getProvider())
                .text(response == null ? null : response.getThought())
                .finishReason(response == null ? null : response.getFinishReason())
                .usage(response == null ? null : response.getUsage())
                .metadata(response == null ? Map.of() : response.getMetadata())
                .build();
        recordLlmCall(syntheticRequest, syntheticResponse);
    }

    /** 记录产物账本。 */
    public void recordArtifact(ArtifactLedgerEntity entity) {
        if (entity == null || artifactLedgerRepository.findByIdempotencyKey(entity.getIdempotencyKey()).isPresent()) {
            if (entity != null) {
                log.info("ledger artifact skipped, artifactType={}, runId={}, requestId={}, reason=idempotent",
                        entity.getArtifactType(),
                        entity.getRunId(),
                        entity.getRequestId());
            }
            return;
        }
        log.info("ledger artifact record, artifactType={}, artifactName={}, sourceType={}, sourceId={}, sessionId={}, runId={}, requestId={}, traceId={}",
                entity.getArtifactType(),
                entity.getArtifactName(),
                entity.getSourceType(),
                entity.getSourceId(),
                entity.getSessionId(),
                entity.getRunId(),
                entity.getRequestId(),
                entity.getTraceId());
        artifactLedgerRepository.save(entity);
    }

    private Map<String, Object> buildToolExt(ToolInvokeRequest request, ToolExecutionResult result, AgentContext context) {
        Map<String, Object> ext = new LinkedHashMap<>();
        ext.put("arguments", request == null ? Map.of() : request.getArguments());
        ext.put("metadata", request == null ? Map.of() : request.getMetadata());
        ext.put("attributes", result == null ? Map.of() : result.getAttributes());
        ext.put("contextAttributes", copyAttributes(context));
        putIfPresent(ext, "toolResult", result == null ? null : result.getOutputText());
        putIfPresent(ext, "llmObservation", result == null ? null : result.getLlmObservation());
        putIfPresent(ext, "structuredOutput", result == null ? null : result.getStructuredOutput());
        putIfPresent(ext, "ledgerFacts", result == null ? null : result.getLedgerFacts());
        putIfPresent(ext, "artifactRefs", result == null ? null : result.getArtifactRefs());
        if (result != null && result.getAttributes() != null) {
            putIfPresent(ext, "skillName", result.getAttributes().get("skillName"));
            putIfPresent(ext, "skillExecutionId", result.getAttributes().get("skillExecutionId"));
            putIfPresent(ext, "skillResultSummary", result.getAttributes().get("skillResultSummary"));
            putIfPresent(ext, "usedTools", result.getAttributes().get("usedTools"));
        }
        return ext;
    }

    private Map<String, Object> buildLlmExt(Map<String, Object> attributes, String llmCallId) {
        Map<String, Object> ext = new LinkedHashMap<>(attributes == null ? Map.of() : attributes);
        putIfPresent(ext, "llmCallId", llmCallId);
        return ext;
    }

    private Map<String, Object> copyAttributes(AgentContext context) {
        if (context == null || context.getAttributes() == null) {
            return new LinkedHashMap<>();
        }
        return new LinkedHashMap<>(context.getAttributes());
    }

    private String resolveRunId(AgentContext context) {
        return resolveRunId(
                context == null ? null : stringValue(context.getAttribute("runId")),
                context == null ? null : context.getRequestId(),
                context == null ? null : context.getSessionId(),
                context == null ? null : context.getTraceId()
        );
    }

    private String resolveRunId(String explicitRunId, String requestId, String sessionId, String traceId) {
        return firstNonBlank(explicitRunId, requestId, sessionId, traceId, UUID.randomUUID().toString());
    }

    private String resolveTraceId(AgentContext context, String requestId, String sessionId) {
        if (context != null && StringUtils.isNotBlank(context.getTraceId())) {
            return context.getTraceId();
        }
        return firstNonBlank(requestId, sessionId, UUID.randomUUID().toString());
    }

    private String buildMessageSummary(LlmRequest request) {
        if (request == null || request.getMessages() == null || request.getMessages().isEmpty()) {
            return "";
        }
        StringBuilder builder = new StringBuilder();
        request.getMessages().stream().limit(3).forEach(message -> {
            if (builder.length() > 0) {
                builder.append(" | ");
            }
            builder.append("[")
                    .append(message.getRole())
                    .append("] ")
                    .append(shorten(message.getContent()));
        });
        return builder.toString();
    }

    private String shortenJson(Object value) {
        return shorten(value == null ? null : JSON.toJSONString(value));
    }

    private String shorten(String text) {
        if (text == null) {
            return "";
        }
        String normalized = text.replace('\n', ' ').replace('\r', ' ').trim();
        if (normalized.length() <= 300) {
            return normalized;
        }
        return normalized.substring(0, 300) + "...";
    }

    private String buildLlmIdempotencyKey(LlmRequest request,
                                          Map<String, Object> attributes,
                                          String traceId,
                                          String requestId,
                                          String scene,
                                          String llmCallId) {
        if (StringUtils.isNotBlank(llmCallId)) {
            return String.join(":", "llm", defaultString(traceId), defaultString(llmCallId));
        }
        return String.join(":",
                "llm",
                defaultString(traceId),
                defaultString(requestId),
                defaultString(request == null ? null : request.getModel()),
                defaultString(scene),
                String.valueOf(intAttr(attributes, "step")),
                shorten(buildMessageSummary(request)));
    }

    private String buildLlmArtifactIdempotencyKey(String traceId,
                                                  String requestId,
                                                  String scene,
                                                  String llmCallId,
                                                  Integer step) {
        if (StringUtils.isNotBlank(llmCallId)) {
            return String.join(":", "artifact", "llm", defaultString(traceId), defaultString(llmCallId));
        }
        return String.join(":",
                "artifact",
                "llm",
                defaultString(traceId),
                defaultString(requestId),
                defaultString(scene),
                String.valueOf(step));
    }

    private String stringAttr(Map<String, Object> attributes, String key) {
        Object value = attributes.get(key);
        return value == null ? null : String.valueOf(value);
    }

    private Integer intAttr(Map<String, Object> attributes, String key) {
        Object value = attributes.get(key);
        if (value == null) {
            return null;
        }
        if (value instanceof Integer integer) {
            return integer;
        }
        try {
            return Integer.parseInt(String.valueOf(value));
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private Instant defaultInstant(Instant value, Instant fallback) {
        return value == null ? fallback : value;
    }

    private String defaultString(String value) {
        return value == null ? "" : value;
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

    private void putIfPresent(Map<String, Object> target, String key, Object value) {
        if (target == null || value == null) {
            return;
        }
        target.put(key, value);
    }

    /** 当主链路未显式创建 run 时，按最小信息补一条隐式 run，保证子账本可关联。 */
    private void touchSessionOnRunStart(String sessionId, String agentId, String requestId, String queryText, Instant now) {
        if (StringUtils.isBlank(sessionId)) {
            return;
        }
        boolean exists = sessionLedgerRepository.findBySessionId(sessionId).isPresent();
        SessionLedgerEntity session = sessionLedgerRepository.findBySessionId(sessionId)
                .orElseGet(() -> SessionLedgerEntity.builder()
                        .sessionId(sessionId)
                        .agentId(agentId)
                        .status(SessionLedgerStatus.ACTIVE.name())
                        .runCount(0)
                        .finishedRunCount(0)
                        .failedRunCount(0)
                        .startedAt(now)
                        .lastActiveAt(now)
                        .idempotencyKey(String.join(":", "session", "create", defaultString(sessionId)))
                        .createdAt(now)
                        .updatedAt(now)
                        .build());
        session.setAgentId(firstNonBlank(agentId, session.getAgentId()));
        session.setStatus(SessionLedgerStatus.ACTIVE.name());
        session.setLatestRequestId(firstNonBlank(requestId, session.getLatestRequestId()));
        session.setLatestQueryText(firstNonBlank(queryText, session.getLatestQueryText()));
        session.setLastActiveAt(now);
        session.setUpdatedAt(now);
        session.setRunCount(defaultInt(session.getRunCount()) + 1);
        if (exists) {
            sessionLedgerRepository.update(session);
        } else {
            sessionLedgerRepository.save(session);
        }
    }

    private void touchSessionOnRunFinish(String sessionId, String requestId, String status, String summary, Instant now) {
        if (StringUtils.isBlank(sessionId)) {
            return;
        }
        boolean exists = sessionLedgerRepository.findBySessionId(sessionId).isPresent();
        SessionLedgerEntity session = sessionLedgerRepository.findBySessionId(sessionId)
                .orElseGet(() -> SessionLedgerEntity.builder()
                        .sessionId(sessionId)
                        .status(SessionLedgerStatus.ACTIVE.name())
                        .runCount(0)
                        .finishedRunCount(0)
                        .failedRunCount(0)
                        .startedAt(now)
                        .lastActiveAt(now)
                        .idempotencyKey(String.join(":", "session", "create", defaultString(sessionId)))
                        .createdAt(now)
                        .updatedAt(now)
                        .build());
        session.setLatestRequestId(firstNonBlank(requestId, session.getLatestRequestId()));
        session.setLatestSummaryText(firstNonBlank(summary, session.getLatestSummaryText()));
        session.setLastActiveAt(now);
        session.setUpdatedAt(now);
        if ("FAILED".equalsIgnoreCase(status) || "ERROR".equalsIgnoreCase(status)) {
            session.setFailedRunCount(defaultInt(session.getFailedRunCount()) + 1);
            session.setStatus(SessionLedgerStatus.FAILED.name());
        } else {
            session.setFinishedRunCount(defaultInt(session.getFinishedRunCount()) + 1);
            session.setStatus(SessionLedgerStatus.COMPLETED.name());
        }
        if (exists) {
            sessionLedgerRepository.update(session);
        } else {
            sessionLedgerRepository.save(session);
        }
    }

    private int defaultInt(Integer value) {
        return value == null ? 0 : value;
    }

    private void ensureRunExists(String runId, String sessionId, String requestId, String traceId, String agentId, String triggerSource) {
        if (StringUtils.isBlank(runId) || runLedgerRepository.findByRunId(runId).isPresent()) {
            return;
        }
        Instant now = Instant.now();
        log.warn("ledger implicit run create, agentId={}, triggerSource={}, sessionId={}, runId={}, requestId={}, traceId={}",
                agentId, triggerSource, sessionId, runId, requestId, traceId);
        runLedgerRepository.save(RunLedgerEntity.builder()
                .runId(runId)
                .sessionId(sessionId)
                .requestId(requestId)
                .traceId(traceId)
                .agentId(agentId)
                .triggerSource(triggerSource)
                .status("RECORDED")
                .startedAt(now)
                .idempotencyKey(String.join(":", "run", "implicit", defaultString(runId)))
                .createdAt(now)
                .updatedAt(now)
                .build());
    }
}
