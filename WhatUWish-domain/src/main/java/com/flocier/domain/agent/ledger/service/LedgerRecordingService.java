package com.flocier.domain.agent.ledger.service;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.alibaba.fastjson.serializer.SerializerFeature;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmRequest;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import com.flocier.domain.agent.runtime.llm.LlmResponse;
import com.flocier.domain.agent.runtime.llm.LlmUsage;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ILlmInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IToolInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerStats;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.runtime.event.RuntimeEventToolPresentation;
import com.flocier.domain.agent.runtime.event.ToolEventSummary;
import com.flocier.domain.agent.ledger.model.vo.SessionLedgerStatus;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.OwnershipPolicy;
import com.flocier.types.auth.UserRequestContext;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

@Slf4j
@Service
@RequiredArgsConstructor
public class LedgerRecordingService {

    private static final String ARTIFACT_TYPE_LLM_RESPONSE = "llm_response";
    private static final String ARTIFACT_TYPE_TOOL_RESULT = "tool_result";
    private static final String STORAGE_TYPE_INLINE_SUMMARY = "inline_summary";
    private static final int PAYLOAD_SCHEMA_VERSION = 1;
    private static final int TOOL_PAYLOAD_SCHEMA_VERSION = 2;
    /** 调用方在 attributes 中携带真实开始/结束时间，账本据此计算 latency。 */
    public static final String ATTR_LEDGER_STARTED_AT = "ledger.startedAt";
    public static final String ATTR_LEDGER_FINISHED_AT = "ledger.finishedAt";
    public static final String CACHE_STATUS_REPORTED = "REPORTED";
    public static final String CACHE_STATUS_NOT_SUPPORTED = "NOT_SUPPORTED";
    public static final String CACHE_STATUS_UNKNOWN = "UNKNOWN";
    /**
     * 辅助 LLM 场景（工作记忆压缩摘要）：没有显式 runId 时不得用 requestId 冒充 Run，
     * 否则会话历史会把辅助行当成幽灵 Run。正常 ReAct/工具调用不受影响。
     */
    private static final Set<String> AUXILIARY_SCENES_WITHOUT_IMPLICIT_RUN =
            Set.of("working_memory_compaction");
    private static final Set<String> SENSITIVE_LEDGER_KEYS = Set.of(
            "authorization", "proxy-authorization", "cookie", "set-cookie",
            "password", "passwd", "secret", "api_key", "apikey",
            "access_token", "accesstoken", "refresh_token", "refreshtoken",
            "client_secret", "clientsecret", "headers", "environment", "env"
    );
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
    public RunLedgerEntity recordRunStarted(AgentContext context, String agentId, String triggerSource) {
        String runId = resolveRunId(context);
        String sessionId = context == null ? null : context.getSessionId();
        String requestId = context == null ? null : context.getRequestId();
        String traceId = resolveTraceId(context, requestId, sessionId);
        String idempotencyKey = String.join(":", "run", "start", defaultString(runId));
        String userId = resolveUserId(context);
        Optional<RunLedgerEntity> existingStart = runLedgerRepository.findByIdempotencyKey(idempotencyKey);
        if (existingStart.isPresent()) {
            RunLedgerEntity entity = existingStart.get();
            SessionLedgerEntity contextSession = findSession(sessionId);
            // 幂等分支也会回填 queryText；归属校验必须在任何 update 之前，避免他人身份改写既有 Run。
            // 归属会话优先取 Run 自身的 sessionId，防止调用方用自己的会话掩盖他人的 Run 归属。
            requireWriteOwnership(findOwnershipSession(entity, sessionId, contextSession), entity, userId);
            String recoveredQuery = firstNonBlank(effectiveQueryText(entity), queryText(context));
            if (StringUtils.isBlank(entity.getQueryText()) && StringUtils.isNotBlank(recoveredQuery)) {
                entity.setQueryText(recoveredQuery);
                entity.setUpdatedAt(Instant.now());
                runLedgerRepository.update(entity);
            }
            log.info("ledger run start skipped, runId={}, requestId={}, reason=idempotent", runId, requestId);
            return entity;
        }
        Instant now = Instant.now();
        SessionLedgerEntity existingSession = findSession(sessionId);
        // 先把归属校验前移到会话/Run 的任何写入之前，拒绝时不得留下半条会话或隐式 Run。
        requireWriteOwnership(existingSession, null, userId);
        touchSessionOnRunStart(existingSession, sessionId, userId, agentId, requestId,
                context == null ? null : context.getQuery(), now);
        log.info("ledger run start record, agentId={}, triggerSource={}, sessionId={}, runId={}, requestId={}, traceId={}",
                agentId,
                triggerSource,
                sessionId,
                runId,
                requestId,
                traceId);
        RunLedgerEntity entity = RunLedgerEntity.builder()
                .runId(runId)
                .sessionId(sessionId)
                .requestId(requestId)
                .traceId(traceId)
                .agentId(agentId)
                .userId(userId)
                .triggerSource(triggerSource)
                .status("RUNNING")
                .queryText(queryText(context))
                .startedAt(now)
                .idempotencyKey(idempotencyKey)
                .ext(runStartExt(context))
                .createdAt(now)
                .updatedAt(now)
                .build();
        runLedgerRepository.save(entity);
        return entity;
    }

    /**
     * D-026：把 Run 创建时解析出的有效步数预算作为账本事实落库。
     * 只读上下文中的服务端解析结果，不回读客户端请求值。
     */
    private Map<String, Object> runStartExt(AgentContext context) {
        Map<String, Object> ext = new LinkedHashMap<>();
        if (context != null && context.getMaxStep() != null && context.getMaxStep() > 0) {
            ext.put(RunLedgerEntity.EXT_MAX_STEP, context.getMaxStep());
        }
        return ext;
    }

    /** 记录一次执行结束，并回填最终状态和摘要。 */
    public RunLedgerEntity recordRunFinished(AgentContext context, String status, String summary, String errorCode, String errorMessage) {
        String runId = resolveRunId(context);
        String sessionId = context == null ? null : context.getSessionId();
        String requestId = context == null ? null : context.getRequestId();
        String traceId = resolveTraceId(context, requestId, sessionId);
        String userId = resolveUserId(context);
        Optional<RunLedgerEntity> existingRun = runLedgerRepository.findByRunId(runId);
        RunLedgerEntity existing = existingRun.orElse(null);
        SessionLedgerEntity existingSession = findSession(sessionId);
        // 旧实现先 update Run、再在 touchSession 中校验会话归属；跨用户 finish 会先覆盖他人
        // Run 的状态/摘要/错误。这里把归属校验前移到构建、修改和落库之前，并且归属会话
        // 优先取 Run 自身的 sessionId，避免 context.sessionId 与 Run.sessionId 不一致时被绕过。
        requireWriteOwnership(findOwnershipSession(existing, sessionId, existingSession), existing, userId);
        Instant now = Instant.now();
        log.info("ledger run finish record, sessionId={}, runId={}, requestId={}, traceId={}, status={}, errorCode={}, summaryLength={}",
                sessionId,
                runId,
                requestId,
                traceId,
                status,
                errorCode,
                summary == null ? 0 : summary.length());
        RunLedgerEntity entity = existingRun
                .orElseGet(() -> RunLedgerEntity.builder()
                        .runId(runId)
                        .sessionId(sessionId)
                        .requestId(requestId)
                        .traceId(traceId)
                        .userId(userId)
                        .startedAt(now)
                        .idempotencyKey(String.join(":", "run", "finish", defaultString(runId)))
                        .createdAt(now)
                        .build());
        entity.setStatus(StringUtils.defaultIfBlank(status, "COMPLETED"));
        entity.setSummary(summary);
        entity.setErrorCode(errorCode);
        entity.setErrorMessage(errorMessage);
        entity.setQueryText(firstNonBlank(effectiveQueryText(entity), queryText(context)));
        entity.setFinishedAt(now);
        entity.setUpdatedAt(now);
        persistPrimaryArtifactId(entity, context);
        if (existingRun.isPresent()) {
            runLedgerRepository.update(entity);
        } else {
            runLedgerRepository.save(entity);
        }
        touchSessionOnRunFinish(existingSession, sessionId, userId, requestId, status, summary, now);
        return entity;
    }

    /**
     * 把实时 RUN_COMPLETED 已确定的权威主交付 ID 写入 Run.ext，供回放直接复用；
     * 只写完成态，失败/等待不携带主交付，也不改动其它 Run 字段语义。
     */
    private void persistPrimaryArtifactId(RunLedgerEntity entity, AgentContext context) {
        if (!"COMPLETED".equalsIgnoreCase(entity.getStatus())
                && !"SUCCESS".equalsIgnoreCase(entity.getStatus())) {
            return;
        }
        Object value = context == null ? null : context.getAttribute(LedgerFactService.PRIMARY_ARTIFACT_ID_ATTRIBUTE);
        String primaryArtifactId = value == null ? null : String.valueOf(value);
        if (StringUtils.isBlank(primaryArtifactId)) {
            return;
        }
        Map<String, Object> ext = entity.getExt() == null
                ? new LinkedHashMap<>() : new LinkedHashMap<>(entity.getExt());
        ext.put(LedgerFactService.PRIMARY_ARTIFACT_ID_ATTRIBUTE, primaryArtifactId);
        entity.setExt(ext);
    }

    /** 记录一次成功的 LLM 调用事实。 */
    public LlmInvocationLedgerEntity recordLlmCall(LlmRequest request, LlmResponse response) {
        return recordLlmCall(request, response, "RECORDED", null, null);
    }

    /**
     * 记录一次最终失败的 LLM 调用事实。
     *
     * <p>失败行不伪造响应正文；只落请求、稳定错误码/文案、真实 start/finish 与 latency。</p>
     */
    public LlmInvocationLedgerEntity recordLlmCallFailure(LlmRequest request, String status,
                                                          String errorCode, String errorMessage) {
        return recordLlmCall(request, null,
                StringUtils.defaultIfBlank(status, "FAILED"), errorCode, errorMessage);
    }

    private LlmInvocationLedgerEntity recordLlmCall(LlmRequest request, LlmResponse response, String status,
                                                    String errorCode, String errorMessage) {
        Map<String, Object> attributes = request == null || request.getAttributes() == null ? Map.of() : request.getAttributes();
        String requestId = stringAttr(attributes, "requestId");
        String sessionId = stringAttr(attributes, "sessionId");
        String traceId = firstNonBlank(stringAttr(attributes, "traceId"), requestId, sessionId, UUID.randomUUID().toString());
        String scene = stringAttr(attributes, "scene");
        String explicitRunId = stringAttr(attributes, "runId");
        // 防回归：压缩摘要等辅助场景缺少显式 runId 时跳过落账，禁止以 requestId 新建辅助 Run。
        if (isAuxiliarySceneWithoutRun(scene, explicitRunId)) {
            log.warn("ledger llm skipped for auxiliary scene without explicit runId, scene={}, requestId={}, sessionId={}",
                    scene, requestId, sessionId);
            return null;
        }
        String runId = resolveRunId(explicitRunId, requestId, sessionId, traceId);
        String llmCallId = firstNonBlank(
                stringAttr(attributes, "llmCallId"),
                stringAttr(attributes, "callId"),
                stringAttr(attributes, "responseId")
        );
        ensureRunExists(runId, sessionId, requestId, traceId, stringAttr(attributes, "agentId"), "llm");
        Map<String, Object> requestPayload = buildLlmRequestPayload(request);
        String requestPayloadJson = toPayloadJson(requestPayload);
        Map<String, Object> responsePayload = buildLlmResponsePayload(response);
        if (StringUtils.isNotBlank(errorCode) || StringUtils.isNotBlank(errorMessage)) {
            responsePayload.put("errorCode", errorCode);
            responsePayload.put("errorMessage", errorMessage);
        }
        String responsePayloadJson = toPayloadJson(responsePayload);
        String idempotencyKey = buildLlmIdempotencyKey(
                canonicalJson(requestPayload),
                runId,
                traceId,
                requestId,
                scene,
                intAttr(attributes, "step"),
                llmCallId
        );
        Optional<LlmInvocationLedgerEntity> existingInvocation = llmInvocationLedgerRepository.findByIdempotencyKey(idempotencyKey);
        if (existingInvocation.isPresent()) {
            log.info("ledger llm record skipped, runId={}, requestId={}, traceId={}, scene={}, reason=idempotent",
                    runId, requestId, traceId, scene);
            return existingInvocation.get();
        }

        Instant now = Instant.now();
        Instant startedAt = instantAttr(attributes, ATTR_LEDGER_STARTED_AT, now);
        Instant finishedAt = instantAttr(attributes, ATTR_LEDGER_FINISHED_AT, now);
        if (finishedAt.isBefore(startedAt)) {
            finishedAt = startedAt;
        }
        long latencyMs = Math.max(0L, Duration.between(startedAt, finishedAt).toMillis());
        LlmUsage usage = response == null ? null : response.getUsage();
        String cacheStatus = resolveCacheStatus(usage);
        String systemFingerprint = systemFingerprint(response);
        log.info("ledger llm record, sessionId={}, runId={}, requestId={}, traceId={}, scene={}, model={}, provider={}, step={}, totalTokens={}, status={}, latencyMs={}, cacheStatus={}",
                sessionId,
                runId,
                requestId,
                traceId,
                scene,
                response == null ? null : response.getModel(),
                response == null ? null : response.getProvider(),
                intAttr(attributes, "step"),
                usage == null ? null : usage.getTotalTokens(),
                status,
                latencyMs,
                cacheStatus);
        LlmInvocationLedgerEntity entity = LlmInvocationLedgerEntity.builder()
                // T-11：允许调用方在流式开始前预分配 ID，使 live delta 与最终事件同身份；
                // 未预分配时保持原有随机 UUID，行数/表结构/幂等语义不变。
                .llmInvocationId(firstNonBlank(
                        stringAttr(attributes, "llmInvocationId"), UUID.randomUUID().toString()))
                .runId(runId)
                .sessionId(sessionId)
                .requestId(requestId)
                .traceId(traceId)
                .stepNo(intAttr(attributes, "step"))
                .provider(response == null ? null : response.getProvider())
                // 失败行没有 response，仍保留请求模型，避免 LLM_FAILED/检查器显示 null。
                .model(response == null
                        ? (request == null ? null : StringUtils.trimToNull(request.getModel()))
                        : response.getModel())
                .scene(scene)
                .requestSummary(buildMessageSummary(request))
                .responseSummary(shorten(response == null ? null : response.getText()))
                .requestPayloadJson(requestPayloadJson)
                .responsePayloadJson(responsePayloadJson)
                .inputTokens(usage == null ? null : usage.getPromptTokens())
                .outputTokens(usage == null ? null : usage.getCompletionTokens())
                .totalTokens(usage == null ? null : usage.getTotalTokens())
                .cachedPromptTokens(usage == null ? null : usage.getCachedPromptTokens())
                .promptTextTokens(usage == null ? null : usage.getPromptTextTokens())
                .promptAudioTokens(usage == null ? null : usage.getPromptAudioTokens())
                .promptImageTokens(usage == null ? null : usage.getPromptImageTokens())
                .completionTextTokens(usage == null ? null : usage.getCompletionTextTokens())
                .completionAudioTokens(usage == null ? null : usage.getCompletionAudioTokens())
                .reasoningTokens(usage == null ? null : usage.getReasoningTokens())
                .cacheStatus(cacheStatus)
                .systemFingerprint(systemFingerprint)
                .maxTokens(usage == null ? null : usage.getContextWindowTokens())
                .latencyMs(latencyMs)
                .status(status)
                .errorCode(errorCode)
                .errorMessage(errorMessage)
                .startedAt(startedAt)
                .finishedAt(finishedAt)
                .idempotencyKey(idempotencyKey)
                .createdAt(now)
                .updatedAt(now)
                .ext(buildLlmExt(attributes, llmCallId))
                .build();
        llmInvocationLedgerRepository.save(entity);
        return entity;
    }

    /** 有 cached 明细才标 REPORTED；usage 存在但没有 cached 字段即网关未提供。 */
    private String resolveCacheStatus(LlmUsage usage) {
        if (usage == null) {
            return CACHE_STATUS_UNKNOWN;
        }
        return usage.getCachedPromptTokens() != null ? CACHE_STATUS_REPORTED : CACHE_STATUS_NOT_SUPPORTED;
    }

    private String systemFingerprint(LlmResponse response) {
        if (response == null || response.getMetadata() == null) {
            return null;
        }
        Object value = response.getMetadata().get("systemFingerprint");
        if (value == null) {
            return null;
        }
        String text = String.valueOf(value);
        return StringUtils.isBlank(text) ? null : text;
    }

    private Instant instantAttr(Map<String, Object> attributes, String key, Instant fallback) {
        Object value = attributes == null ? null : attributes.get(key);
        if (value instanceof Instant instant) {
            return instant;
        }
        if (value == null) {
            return fallback;
        }
        try {
            return Instant.parse(String.valueOf(value));
        } catch (RuntimeException ignored) {
            return fallback;
        }
    }

    /** 记录一次 Tool 调用事实。 */
    public ToolInvocationLedgerEntity recordToolCall(AgentContext context, ToolInvokeRequest request, ToolExecutionResult result) {
        String traceId = resolveTraceId(context, request == null ? null : request.getRequestId(), request == null ? null : request.getSessionId());
        String sessionId = firstNonBlank(context == null ? null : context.getSessionId(), request == null ? null : request.getSessionId());
        String requestId = firstNonBlank(context == null ? null : context.getRequestId(), request == null ? null : request.getRequestId());
        String runId = resolveRunId(
                context == null ? null : stringValue(context.getAttribute("runId")),
                requestId,
                sessionId,
                traceId
        );
        String toolCallId = firstNonBlank(
                request == null ? null : request.getToolCallId(),
                result == null ? null : result.getToolCallId()
        );
        String llmInvocationId = firstNonBlank(
                request == null || request.getMetadata() == null ? null : stringValue(request.getMetadata().get("llmInvocationId")),
                context == null ? null : context.getCurrentLlmInvocationId()
        );
        Integer dispatchOrder = integerValue(request == null || request.getMetadata() == null
                ? null
                : request.getMetadata().get("dispatchOrder"));
        ensureRunExists(runId, sessionId, requestId, traceId, stringAttr(copyAttributes(context), "agentId"), "tool");
        String requestPayloadJson = toPayloadJson(buildToolRequestPayload(request, runId, traceId, sessionId, requestId));
        String responsePayloadJson = toPayloadJson(buildToolResponsePayload(result));
        String idempotencyKey = String.join(":",
                "tool",
                defaultString(traceId),
                defaultString(toolCallId),
                String.valueOf(request == null ? null : request.getStep()));
        Optional<ToolInvocationLedgerEntity> existingToolInvocation = toolInvocationLedgerRepository.findByIdempotencyKey(idempotencyKey);
        if (existingToolInvocation.isPresent()) {
            log.info("ledger tool record skipped, runId={}, requestId={}, traceId={}, toolCallId={}, reason=idempotent",
                    runId, requestId, traceId, toolCallId);
            return existingToolInvocation.get();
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
        ToolInvocationLedgerEntity entity = ToolInvocationLedgerEntity.builder()
                .toolInvocationId(UUID.randomUUID().toString())
                .toolCallId(toolCallId)
                .llmInvocationId(llmInvocationId)
                .dispatchOrder(dispatchOrder)
                .runId(runId)
                .sessionId(sessionId)
                .requestId(requestId)
                .traceId(traceId)
                .stepNo(context == null ? null : context.getCurrentStep())
                .toolName(result == null ? null : result.getToolName())
                .toolType(result == null ? null : result.getSourceType())
                .requestSummary(shortenJson(request == null ? null : request.getArguments()))
                .responseSummary(result == null ? null : shorten(result.getPreferredObservationText()))
                .requestPayloadJson(requestPayloadJson)
                .responsePayloadJson(responsePayloadJson)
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
                .build();
        toolInvocationLedgerRepository.save(entity);
        return entity;

    }

    /** 预创建工具调用事实，供普通工具与自持生命周期的 Rich Tool 共用。 */
    public ToolInvocationLedgerEntity startToolInvocation(AgentContext context,
                                                           ToolInvokeRequest request,
                                                           String toolName,
                                                           String toolType) {
        String traceId = resolveTraceId(context, request == null ? null : request.getRequestId(), request == null ? null : request.getSessionId());
        String sessionId = firstNonBlank(context == null ? null : context.getSessionId(), request == null ? null : request.getSessionId());
        String requestId = firstNonBlank(context == null ? null : context.getRequestId(), request == null ? null : request.getRequestId());
        String runId = resolveRunId(context == null ? null : stringValue(context.getAttribute("runId")), requestId, sessionId, traceId);
        String toolCallId = request == null ? null : request.getToolCallId();
        String llmInvocationId = firstNonBlank(
                request == null || request.getMetadata() == null ? null : stringValue(request.getMetadata().get("llmInvocationId")),
                context == null ? null : context.getCurrentLlmInvocationId());
        Integer dispatchOrder = integerValue(request == null || request.getMetadata() == null ? null : request.getMetadata().get("dispatchOrder"));
        ensureRunExists(runId, sessionId, requestId, traceId, stringAttr(copyAttributes(context), "agentId"), "tool");
        String idempotencyKey = String.join(":", "tool", "start", defaultString(traceId), defaultString(toolCallId),
                String.valueOf(request == null ? null : request.getStep()));
        Optional<ToolInvocationLedgerEntity> existing = toolInvocationLedgerRepository.findByIdempotencyKey(idempotencyKey);
        if (existing.isPresent()) {
            return existing.get();
        }
        Instant now = Instant.now();
        ToolInvocationLedgerEntity entity = ToolInvocationLedgerEntity.builder()
                .toolInvocationId(UUID.randomUUID().toString())
                .toolCallId(toolCallId)
                .llmInvocationId(llmInvocationId)
                .dispatchOrder(dispatchOrder)
                .runId(runId)
                .sessionId(sessionId)
                .requestId(requestId)
                .traceId(traceId)
                .stepNo(context == null ? null : context.getCurrentStep())
                .toolName(toolName)
                .toolType(toolType)
                .requestSummary(shortenJson(request == null ? null : request.getArguments()))
                .requestPayloadJson(toPayloadJson(buildToolRequestPayload(request, runId, traceId, sessionId, requestId)))
                .status("RUNNING")
                .startedAt(now)
                .idempotencyKey(idempotencyKey)
                .createdAt(now)
                .updatedAt(now)
                .ext(buildToolLifecycleExt(request, context, toolType))
                .build();
        toolInvocationLedgerRepository.save(entity);
        return entity;
    }

    /** 将已创建的工具调用更新为唯一终态，不新增第二条 Tool Invocation。 */
    public ToolInvocationLedgerEntity finishToolInvocation(ToolInvocationLedgerEntity entity, ToolExecutionResult result) {
        if (entity == null || StringUtils.isBlank(entity.getToolInvocationId())) {
            throw new IllegalArgumentException("A persisted tool invocation is required before finishing a tool");
        }
        if (!"RUNNING".equalsIgnoreCase(entity.getStatus())) {
            return entity;
        }
        Instant finishedAt = result == null ? Instant.now() : defaultInstant(result.getFinishedAt(), Instant.now());
        ToolInvocationLedgerEntity finished = entity.toBuilder()
                .responseSummary(result == null ? null : shorten(result.getPreferredObservationText()))
                .responsePayloadJson(toPayloadJson(buildToolResponsePayload(result)))
                .latencyMs(result == null ? null : result.getDurationMs())
                .status(normalizeToolStatus(result == null ? "FAILED" : result.getStatus()))
                .finishedAt(finishedAt)
                .errorCode(result == null ? "tool_missing_result" : result.getErrorCode())
                .errorMessage(result == null ? "Tool did not return a final result" : result.getErrorMessage())
                .artifactRef(result == null || result.getArtifactRefs() == null || result.getArtifactRefs().isEmpty()
                        ? null : result.getArtifactRefs().get(0))
                .ext(withResultSummary(entity.getExt(), result))
                .updatedAt(Instant.now())
                .build();
        toolInvocationLedgerRepository.update(finished);
        return finished;
    }

    /** 工具终态沿用既有小写约定，仅把取消统一为可查询的 CANCELLED。 */
    private String normalizeToolStatus(String status) {
        return "cancelled".equalsIgnoreCase(status) ? "CANCELLED" : status;
    }

    private Map<String, Object> buildToolLifecycleExt(ToolInvokeRequest request, AgentContext context, String toolType) {
        Map<String, Object> ext = buildToolExt(request, null, context);
        ext.put("lifecycle", "rich_python".equalsIgnoreCase(toolType) ? "rich_tool" : "two_phase");
        return ext;
    }

    /** 将 tool ask 视为一类特殊的 LLM 调用，统一写入账本。 */
    public LlmInvocationLedgerEntity recordToolAsk(ToolAskRequest request, ToolAskResponse response) {
        Map<String, Object> responseMetadata = response == null || response.getMetadata() == null
                ? new LinkedHashMap<>()
                : new LinkedHashMap<>(response.getMetadata());
        responseMetadata.put("toolCalls", serializeToolCalls(response == null ? null : response.getToolCalls()));
        responseMetadata.put("toolCallCount",
                response == null || response.getToolCalls() == null ? 0 : response.getToolCalls().size());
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
                .reasoning(response == null ? null : response.getReasoning())
                .finishReason(response == null ? null : response.getFinishReason())
                .usage(response == null ? null : response.getUsage())
                .metadata(responseMetadata)
                .build();
        return recordLlmCall(syntheticRequest, syntheticResponse);
    }

    /** 按 Artifact 身份查询当前版本；供 ArtifactLifecycleService 做逻辑身份判断。 */
    public ArtifactLedgerEntity findArtifactByArtifactId(String artifactId) {
        if (StringUtils.isBlank(artifactId)) {
            return null;
        }
        return artifactLedgerRepository.findByArtifactId(artifactId).orElse(null);
    }

    /** T-07 兜底：同 Run 同路径+hash 或同文件名+hash 的既有产物。 */
    public ArtifactLedgerEntity findRecordedSameOutput(ArtifactLedgerEntity candidate) {
        return findSameRunOutput(candidate);
    }

    /**
     * 原地更新同一逻辑产物的当前版本；expectedFileHash 做乐观校验。
     * 只更新产物内容字段，不改 LLM 行、表结构或 immutable 身份列。
     */
    public boolean updateArtifact(ArtifactLedgerEntity entity, String expectedFileHash) {
        if (entity == null || StringUtils.isBlank(entity.getArtifactId())) {
            return false;
        }
        return artifactLedgerRepository.updateArtifact(entity, expectedFileHash);
    }

    /** 记录可复用、可寻址的运行产物。 */
    public ArtifactLedgerEntity recordArtifact(ArtifactLedgerEntity entity) {
        return recordArtifact(entity, true);
    }

    /**
     * @param sameRunDedupe 是否执行 T-07 同 Run 输出兜底去重。
     *                      逻辑路径登记为 true；协议 ID / stableRef 登记为 false，避免把工具返回的新 ID 折到旧行。
     */
    public ArtifactLedgerEntity recordArtifact(ArtifactLedgerEntity entity, boolean sameRunDedupe) {
        if (entity == null) {
            return null;
        }
        String rejectionReason = artifactRejectionReason(entity);
        if (rejectionReason != null) {
            // 拒绝日志只记录定位是否存在，不打印 storageRef/storageKey/URL 值，避免对象路径进入日志。
            log.warn("ledger artifact rejected, artifactType={}, hasStorageRef={}, hasStorageKey={}, hasDownloadUrl={}, hasPreviewUrl={}, sourceType={}, sourceId={}, toolInvocationId={}, toolCallId={}, runId={}, requestId={}, reason={}",
                    entity.getArtifactType(),
                    StringUtils.isNotBlank(entity.getStorageRef()),
                    StringUtils.isNotBlank(entity.getStorageKey()),
                    StringUtils.isNotBlank(entity.getDownloadUrl()),
                    StringUtils.isNotBlank(entity.getPreviewUrl()),
                    entity.getSourceType(),
                    entity.getSourceId(),
                    entity.getToolInvocationId(),
                    entity.getToolCallId(),
                    entity.getRunId(),
                    entity.getRequestId(),
                    rejectionReason);
            return null;
        }
        if (artifactLedgerRepository.findByIdempotencyKey(entity.getIdempotencyKey()).isPresent()) {
            log.info("ledger artifact skipped, artifactType={}, runId={}, requestId={}, reason=idempotent",
                    entity.getArtifactType(),
                    entity.getRunId(),
                    entity.getRequestId());
            return artifactLedgerRepository.findByIdempotencyKey(entity.getIdempotencyKey()).orElse(null);
        }
        // T-07 §12.1：同一 Run 内同一输出路径/内容只保留一条 Artifact，显式登记复用原 ID。
        ArtifactLedgerEntity sameRunOutput = sameRunDedupe ? findSameRunOutput(entity) : null;
        if (sameRunOutput != null) {
            log.info("ledger artifact deduplicated, runId={}, requestedArtifactId={}, existingArtifactId={}, sourceType={}",
                    entity.getRunId(), entity.getArtifactId(), sameRunOutput.getArtifactId(), entity.getSourceType());
            return sameRunOutput;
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
        return entity;
    }

    private Map<String, Object> buildLlmRequestPayload(LlmRequest request) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("schemaVersion", PAYLOAD_SCHEMA_VERSION);
        payload.put("model", request == null ? null : request.getModel());
        payload.put("temperature", request == null ? null : request.getTemperature());
        payload.put("maxTokens", request == null ? null : request.getMaxTokens());
        payload.put("stream", request == null ? null : request.getStream());
        payload.put("messages", request == null ? List.of() : serializeLlmMessages(request.getMessages()));
        payload.put("attributes", request == null ? Map.of() : sanitizeForLedger(request.getAttributes()));
        return payload;
    }

    private Map<String, Object> buildLlmResponsePayload(LlmResponse response) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("schemaVersion", PAYLOAD_SCHEMA_VERSION);
        payload.put("responseAvailable", response != null);
        payload.put("provider", response == null ? null : response.getProvider());
        payload.put("model", response == null ? null : response.getModel());
        payload.put("text", response == null ? null : response.getText());
        payload.put("reasoning", response == null ? null : response.getReasoning());
        // reasoning 仍属于本次 react_tool_ask 行；该标记说明它对应的事件 scene。
        payload.put("reasoningScene", response == null || StringUtils.isBlank(response.getReasoning())
                ? null : "llm_reasoning");
        payload.put("toolCallCount", toolCallCount(response));
        payload.put("finishReason", response == null ? null : response.getFinishReason());
        Map<String, Object> usage = new LinkedHashMap<>();
        LlmUsage responseUsage = response == null ? null : response.getUsage();
        usage.put("promptTokens", responseUsage == null ? null : responseUsage.getPromptTokens());
        usage.put("completionTokens", responseUsage == null ? null : responseUsage.getCompletionTokens());
        usage.put("totalTokens", responseUsage == null ? null : responseUsage.getTotalTokens());
        usage.put("cachedPromptTokens", responseUsage == null ? null : responseUsage.getCachedPromptTokens());
        usage.put("promptTextTokens", responseUsage == null ? null : responseUsage.getPromptTextTokens());
        usage.put("promptAudioTokens", responseUsage == null ? null : responseUsage.getPromptAudioTokens());
        usage.put("promptImageTokens", responseUsage == null ? null : responseUsage.getPromptImageTokens());
        usage.put("completionTextTokens", responseUsage == null ? null : responseUsage.getCompletionTextTokens());
        usage.put("completionAudioTokens", responseUsage == null ? null : responseUsage.getCompletionAudioTokens());
        usage.put("reasoningTokens", responseUsage == null ? null : responseUsage.getReasoningTokens());
        usage.put("maxTokens", responseUsage == null ? null : responseUsage.getContextWindowTokens());
        usage.put("cacheStatus", resolveCacheStatus(responseUsage));
        payload.put("usage", usage);
        payload.put("metadata", response == null ? Map.of() : sanitizeForLedger(response.getMetadata()));
        return payload;
    }

    /** toolAsk 在 metadata 中写入本轮 tool call 数；普通 LlmResponse 为 null（旧事件未知）。 */
    private Integer toolCallCount(LlmResponse response) {
        if (response == null || response.getMetadata() == null) {
            return null;
        }
        Object value = response.getMetadata().get("toolCallCount");
        if (value instanceof Number number) {
            return number.intValue();
        }
        if (value == null) {
            return null;
        }
        try {
            return Integer.valueOf(String.valueOf(value));
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    /** 同一 Run 内按输出路径 + 内容哈希（或文件名 + 哈希）判定重复产物。 */
    private ArtifactLedgerEntity findSameRunOutput(ArtifactLedgerEntity candidate) {
        if (candidate == null || StringUtils.isBlank(candidate.getRunId())) {
            return null;
        }
        String candidatePath = artifactRelativePath(candidate);
        String candidateHash = candidate.getFileHash();
        if (StringUtils.isBlank(candidatePath) && StringUtils.isBlank(candidateHash)) {
            return null;
        }
        try {
            for (ArtifactLedgerEntity existing : artifactLedgerRepository.findByRunId(candidate.getRunId())) {
                if (existing == null || Integer.valueOf(1).equals(existing.getDeleted())) {
                    continue;
                }
                if (StringUtils.equals(candidate.getArtifactId(), existing.getArtifactId())) {
                    continue;
                }
                if (sameOutput(existing, candidate, candidatePath, candidateHash)) {
                    return existing;
                }
            }
        } catch (RuntimeException failure) {
            log.warn("ledger artifact dedupe lookup failed, runId={}, errorType={}",
                    candidate.getRunId(), failure.getClass().getSimpleName());
        }
        return null;
    }

    private boolean sameOutput(ArtifactLedgerEntity existing, ArtifactLedgerEntity candidate,
                               String candidatePath, String candidateHash) {
        String existingPath = artifactRelativePath(existing);
        if (StringUtils.isNotBlank(candidatePath) && candidatePath.equals(existingPath)) {
            if (StringUtils.isBlank(candidateHash) || StringUtils.isBlank(existing.getFileHash())) {
                return true;
            }
            return candidateHash.equals(existing.getFileHash());
        }
        return StringUtils.isNotBlank(candidateHash)
                && candidateHash.equals(existing.getFileHash())
                && StringUtils.equals(candidate.getFileName(), existing.getFileName());
    }

    private String artifactRelativePath(ArtifactLedgerEntity artifact) {
        if (artifact == null) {
            return null;
        }
        if (StringUtils.isNotBlank(artifact.getMetadataJson())) {
            try {
                JSONObject metadata = JSON.parseObject(artifact.getMetadataJson());
                if (metadata != null) {
                    String relative = firstNonBlank(metadata.getString("relativePath"),
                            metadata.getString("workspacePath"));
                    if (StringUtils.isNotBlank(relative)) {
                        return normalizeRelativePath(relative);
                    }
                }
            } catch (RuntimeException ignored) {
                // 旧 metadata 格式无效时继续尝试 sourceId。
            }
        }
        if ("workspace_register".equalsIgnoreCase(artifact.getSourceType())
                && StringUtils.isNotBlank(artifact.getSourceId())) {
            return normalizeRelativePath(artifact.getSourceId());
        }
        return null;
    }

    private String normalizeRelativePath(String value) {
        if (value == null) {
            return null;
        }
        String normalized = value.replace('\\', '/').trim();
        while (normalized.startsWith("./")) {
            normalized = normalized.substring(2);
        }
        return normalized;
    }

    private List<Map<String, Object>> serializeLlmMessages(List<LlmMessage> messages) {
        if (messages == null || messages.isEmpty()) {
            return List.of();
        }
        List<Map<String, Object>> serialized = new ArrayList<>();
        for (LlmMessage message : messages) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("role", message == null || message.getRole() == null ? null : message.getRole().name());
            item.put("content", message == null ? null : message.getContent());
            item.put("toolCalls", message == null ? List.of() : serializeToolCalls(message.getToolCalls()));
            item.put("toolCallId", message == null ? null : message.getToolCallId());
            item.put("metadata", message == null ? Map.of() : sanitizeForLedger(message.getMetadata()));
            serialized.add(item);
        }
        return serialized;
    }

    private List<Map<String, Object>> serializeToolCalls(List<ToolCall> toolCalls) {
        if (toolCalls == null || toolCalls.isEmpty()) {
            return List.of();
        }
        List<Map<String, Object>> serialized = new ArrayList<>();
        for (ToolCall toolCall : toolCalls) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", toolCall == null ? null : toolCall.getId());
            item.put("type", toolCall == null ? null : toolCall.getType());
            Map<String, Object> function = new LinkedHashMap<>();
            function.put("name", toolCall == null || toolCall.getFunction() == null ? null : toolCall.getFunction().getName());
            function.put("arguments", toolCall == null || toolCall.getFunction() == null ? null : toolCall.getFunction().getArguments());
            item.put("function", function);
            serialized.add(item);
        }
        return serialized;
    }

    private Map<String, Object> buildToolRequestPayload(ToolInvokeRequest request,
                                                         String runId,
                                                         String traceId,
                                                         String sessionId,
                                                         String requestId) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("schemaVersion", TOOL_PAYLOAD_SCHEMA_VERSION);
        payload.put("toolName", request == null ? null : request.getToolName());
        payload.put("toolCallId", request == null ? null : request.getToolCallId());
        payload.put("arguments", request == null ? Map.of() : sanitizeForLedger(request.getArguments()));
        payload.put("metadata", request == null ? Map.of() : sanitizeForLedger(request.getMetadata()));
        payload.put("sourceHint", request == null ? null : request.getSourceHint());
        payload.put("requestId", requestId);
        payload.put("sessionId", sessionId);
        payload.put("runId", runId);
        payload.put("traceId", traceId);
        payload.put("step", request == null ? null : request.getStep());
        return payload;
    }

    private Map<String, Object> buildToolResponsePayload(ToolExecutionResult result) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("schemaVersion", TOOL_PAYLOAD_SCHEMA_VERSION);
        payload.put("resultAvailable", result != null);
        payload.put("toolName", result == null ? null : result.getToolName());
        payload.put("toolCallId", result == null ? null : result.getToolCallId());
        payload.put("sourceType", result == null ? null : result.getSourceType());
        payload.put("success", result != null && result.isSuccess());
        payload.put("status", result == null ? null : result.getStatus());
        payload.put("errorCode", result == null ? null : result.getErrorCode());
        payload.put("errorMessage", result == null ? null : result.getErrorMessage());
        payload.put("llmObservation", result == null ? null : result.getLlmObservation());
        payload.put("result", result == null ? null : sanitizeForLedger(canonicalToolResult(result)));
        payload.put("artifactRefs", result == null ? List.of() : sanitizeForLedger(result.getArtifactRefs()));
        payload.put("attributes", result == null ? Map.of() : sanitizeForLedger(result.getAttributes()));
        payload.put("startedAt", result == null || result.getStartedAt() == null ? null : result.getStartedAt().toString());
        payload.put("finishedAt", result == null || result.getFinishedAt() == null ? null : result.getFinishedAt().toString());
        payload.put("durationMs", result == null ? null : result.getDurationMs());
        return payload;
    }

    private Object sanitizeForLedger(Object value) {
        if (value == null || value instanceof String || value instanceof Number || value instanceof Boolean) {
            return value;
        }
        if (value instanceof Instant instant) {
            return instant.toString();
        }
        if (value instanceof Enum<?> enumValue) {
            return enumValue.name();
        }
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> sanitized = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                String key = String.valueOf(entry.getKey());
                sanitized.put(key, isSensitiveLedgerKey(key) ? "[REDACTED]" : sanitizeForLedger(entry.getValue()));
            }
            return sanitized;
        }
        if (value instanceof Iterable<?> iterable) {
            List<Object> sanitized = new ArrayList<>();
            for (Object item : iterable) {
                sanitized.add(sanitizeForLedger(item));
            }
            return sanitized;
        }
        return value;
    }

    private boolean isSensitiveLedgerKey(String key) {
        if (key == null) {
            return false;
        }
        return SENSITIVE_LEDGER_KEYS.contains(key.replace('-', '_').toLowerCase(Locale.ROOT));
    }

    private String toPayloadJson(Map<String, Object> payload) {
        return JSON.toJSONString(payload, SerializerFeature.WriteMapNullValue);
    }

    private String canonicalJson(Map<String, Object> payload) {
        return JSON.toJSONString(payload, SerializerFeature.MapSortField, SerializerFeature.WriteMapNullValue);
    }

    private Map<String, Object> buildToolExt(ToolInvokeRequest request, ToolExecutionResult result, AgentContext context) {
        Map<String, Object> ext = new LinkedHashMap<>();
        putIfPresent(ext, "agentId", context == null ? null : context.getAttribute("agentId"));
        if (result != null && result.getAttributes() != null) {
            putIfPresent(ext, "skillName", result.getAttributes().get("skillName"));
            putIfPresent(ext, "skillExecutionId", result.getAttributes().get("skillExecutionId"));
            putIfPresent(ext, "skillResultSummary", result.getAttributes().get("skillResultSummary"));
            putIfPresent(ext, "usedTools", result.getAttributes().get("usedTools"));
        }
        if (result != null) {
            putIfPresent(ext, "resultSummary", ToolEventSummary.result(result.getToolName(), result.getStatus(),
                    result.isSuccess(), result.getStructuredOutput(), result.getArtifactDescriptors(),
                    result.getErrorCode(), result.getErrorMessage()));
        }
        return ext;
    }

    private Map<String, Object> withResultSummary(Map<String, Object> source, ToolExecutionResult result) {
        Map<String, Object> ext = source == null ? new LinkedHashMap<>() : new LinkedHashMap<>(source);
        if (result == null) {
            ext.remove("resultSummary");
            return ext;
        }
        String summary = ToolEventSummary.result(result.getToolName(), result.getStatus(), result.isSuccess(),
                result.getStructuredOutput(), result.getArtifactDescriptors(),
                result.getErrorCode(), result.getErrorMessage());
        if (StringUtils.isNotBlank(summary)) {
            ext.put("resultSummary", summary);
        } else {
            ext.remove("resultSummary");
        }
        return ext;
    }

    private Object canonicalToolResult(ToolExecutionResult result) {
        return RuntimeEventToolPresentation.canonicalResult(result);
    }

    private Map<String, Object> buildLlmExt(Map<String, Object> attributes, String llmCallId) {
        Map<String, Object> ext = new LinkedHashMap<>();
        Object sanitizedAttributes = sanitizeForLedger(attributes == null ? Map.of() : attributes);
        if (sanitizedAttributes instanceof Map<?, ?> sanitizedMap) {
            sanitizedMap.forEach((key, value) -> ext.put(String.valueOf(key), value));
        }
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

    /** 辅助场景是否缺少可附着的显式 Run。 */
    private boolean isAuxiliarySceneWithoutRun(String scene, String explicitRunId) {
        return StringUtils.isNotBlank(scene)
                && StringUtils.isBlank(explicitRunId)
                && AUXILIARY_SCENES_WITHOUT_IMPLICIT_RUN.contains(scene.trim().toLowerCase(Locale.ROOT));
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

    private String buildLlmIdempotencyKey(String canonicalRequestPayload,
                                          String runId,
                                          String traceId,
                                          String requestId,
                                          String scene,
                                          Integer stepNo,
                                          String llmCallId) {
        Map<String, Object> scope = new LinkedHashMap<>();
        scope.put("runId", runId);
        scope.put("traceId", traceId);
        scope.put("requestId", requestId);
        scope.put("scene", scene);
        scope.put("stepNo", stepNo);
        scope.put("llmCallId", llmCallId);
        scope.put("request", StringUtils.isNotBlank(llmCallId) ? null : canonicalRequestPayload);
        return "llm:" + sha256(canonicalJson(scope)).substring(0, 48);
    }

    private String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(defaultString(value).getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 算法不可用", exception);
        }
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

    private Integer integerValue(Object value) {
        if (value instanceof Number number) {
            return number.intValue();
        }
        if (value == null || StringUtils.isBlank(String.valueOf(value))) {
            return null;
        }
        try {
            return Integer.valueOf(String.valueOf(value));
        } catch (NumberFormatException exception) {
            return null;
        }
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

    private String artifactRejectionReason(ArtifactLedgerEntity entity) {
        if (isLegacyPseudoArtifact(entity)) {
            return "legacy_pseudo_artifact";
        }
        if (!hasArtifactLocation(entity)) {
            return "missing_storage_location";
        }
        if (StringUtils.isBlank(entity.getSourceType())
                && StringUtils.isBlank(entity.getSourceId())
                && StringUtils.isBlank(entity.getToolInvocationId())
                && StringUtils.isBlank(entity.getToolCallId())) {
            return "missing_source";
        }
        if (StringUtils.isBlank(entity.getRunId())
                && StringUtils.isBlank(entity.getRequestId())
                && StringUtils.isBlank(entity.getTraceId())) {
            return "missing_trace_context";
        }
        return null;
    }

    private boolean isLegacyPseudoArtifact(ArtifactLedgerEntity entity) {
        return equalsIgnoreCase(ARTIFACT_TYPE_LLM_RESPONSE, entity.getArtifactType())
                || equalsIgnoreCase(ARTIFACT_TYPE_TOOL_RESULT, entity.getArtifactType())
                || equalsIgnoreCase(STORAGE_TYPE_INLINE_SUMMARY, entity.getStorageType());
    }

    private boolean hasArtifactLocation(ArtifactLedgerEntity entity) {
        return StringUtils.isNotBlank(entity.getStorageRef())
                || StringUtils.isNotBlank(entity.getStorageKey())
                || StringUtils.isNotBlank(entity.getDownloadUrl())
                || StringUtils.isNotBlank(entity.getPreviewUrl());
    }

    private boolean equalsIgnoreCase(String expected, String actual) {
        return expected.equalsIgnoreCase(defaultString(actual));
    }

    /**
     * 当主链路未显式创建 run 时，按最小信息补一条隐式 run，保证子账本可关联。
     * 归属校验由调用方在任何写入前完成，本方法不再重复校验，以保证拒绝路径零行变更。
     */
    private void touchSessionOnRunStart(SessionLedgerEntity existing, String sessionId, String userId, String agentId,
                                        String requestId, String queryText, Instant now) {
        if (StringUtils.isBlank(sessionId)) {
            return;
        }
        boolean exists = existing != null;
        SessionLedgerEntity session = exists
                ? existing
                : SessionLedgerEntity.builder()
                        .sessionId(sessionId)
                        .userId(userId)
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
                        .build();
        session.setAgentId(firstNonBlank(agentId, session.getAgentId()));
        session.setStatus(SessionLedgerStatus.ACTIVE.name());
        session.setLatestRequestId(firstNonBlank(requestId, session.getLatestRequestId()));
        session.setLatestQueryText(firstNonBlank(queryText, session.getLatestQueryText()));
        if (StringUtils.isBlank(session.getTitle()) && StringUtils.isNotBlank(queryText)) {
            session.setTitle(defaultSessionTitle(queryText));
        }
        session.setLastActiveAt(now);
        session.setUpdatedAt(now);
        session.setRunCount(defaultInt(session.getRunCount()) + 1);
        if (exists) {
            sessionLedgerRepository.update(session);
        } else {
            sessionLedgerRepository.save(session);
        }
    }

    private void touchSessionOnRunFinish(SessionLedgerEntity existing, String sessionId, String userId, String requestId,
                                         String status, String summary, Instant now) {
        if (StringUtils.isBlank(sessionId)) {
            return;
        }
        RunLedgerStats stats = runLedgerRepository.countBySessionId(sessionId);
        boolean exists = existing != null;
        SessionLedgerEntity session = exists
                ? existing
                : SessionLedgerEntity.builder()
                        .sessionId(sessionId)
                        .userId(userId)
                        .status(SessionLedgerStatus.ACTIVE.name())
                        .runCount(0)
                        .finishedRunCount(0)
                        .failedRunCount(0)
                        .startedAt(now)
                        .lastActiveAt(now)
                        .idempotencyKey(String.join(":", "session", "create", defaultString(sessionId)))
                        .createdAt(now)
                        .updatedAt(now)
                        .build();
        session.setLatestRequestId(firstNonBlank(requestId, session.getLatestRequestId()));
        session.setLatestSummaryText(firstNonBlank(summary, session.getLatestSummaryText()));
        session.setLastActiveAt(now);
        session.setUpdatedAt(now);
        session.setRunCount(defaultInt(stats.getRunCount()));
        session.setFinishedRunCount(defaultInt(stats.getFinishedRunCount()));
        session.setFailedRunCount(defaultInt(stats.getFailedRunCount()));
        if (RunLedgerStats.isCancelledStatus(status)) {
            // 用户主动停止不是会话失败：会话保持可继续对话的 ACTIVE 状态。
            session.setStatus(SessionLedgerStatus.ACTIVE.name());
        } else if (RunLedgerStats.isFailedStatus(status)) {
            session.setStatus(SessionLedgerStatus.FAILED.name());
        } else {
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

    /** 默认会话标题上限；session_ledger.title 为 varchar(255)，120 字足够展示完整标题且不超列宽。 */
    private static final int DEFAULT_SESSION_TITLE_MAX_LENGTH = 120;

    /** 会话首次开始时用首条用户消息生成标题，超过上限截断并加省略号；用户改名后 title 非空，不再覆盖。 */
    private String defaultSessionTitle(String queryText) {
        String normalized = queryText.replaceAll("[\\r\\n]+", " ").trim();
        if (normalized.length() <= DEFAULT_SESSION_TITLE_MAX_LENGTH) {
            return normalized;
        }
        return normalized.substring(0, DEFAULT_SESSION_TITLE_MAX_LENGTH - 1).trim() + "…";
    }

    /** 优先使用上下文显式携带的用户；异步线程由 UserContextScope 兜底。 */
    private String resolveUserId(AgentContext context) {
        if (context != null && StringUtils.isNotBlank(context.getUserId())) {
            return context.getUserId();
        }
        return UserRequestContext.currentUserId();
    }

    /**
     * 写侧归属总入口：在 {@code recordRunStarted}/{@code recordRunFinished} 的任何 Run/会话写之前调用。
     *
     * <p>规则（与读侧 {@code RuntimeHistoryQueryService#ownerOf} / {@code ArtifactOwnership} 对齐）：</p>
     * <ul>
     *   <li>{@code userId == null}：升级前/服务端内部链路，保持原有放行语义（测试需注明不是 HTTP 用户可触发路径）；</li>
     *   <li>已有 Run 且 {@code run.userId} 非空：Run 归属必须匹配，再校验会话归属；
     *       会话归属更严格时以会话为准（数据不一致时不允许用 Run 归属放宽）；</li>
     *   <li>已有 Run 但 {@code run.userId} 为空：回退会话归属。会话存在时按会话归属判定
     *       （会话 A 即使调用者是 ADMIN 也拒绝；会话空归属才允许 ADMIN）；只有真正无会话的
     *       旧数据 Run 才按空归属 Run 处理，仅 ADMIN 可写。</li>
     *   <li>无既有 Run：按会话归属校验；新会话/无会话时由 {@link OwnershipPolicy} 放行。</li>
     * </ul>
     */
    private void requireWriteOwnership(SessionLedgerEntity session, RunLedgerEntity run, String userId) {
        if (userId == null) {
            return;
        }
        if (run != null && StringUtils.isBlank(run.getUserId())) {
            if (session != null) {
                // 空归属 Run 回退会话归属：与读侧 ownerOf / ArtifactOwnership 的规则一致。
                requireSessionOwnership(session, userId);
            } else {
                // 真正无归属的旧数据 Run（无会话可回退）：仅 ADMIN 可写。
                requireRunOwnership(run, userId);
            }
            return;
        }
        if (run != null) {
            requireRunOwnership(run, userId);
        }
        requireSessionOwnership(session, userId);
    }

    /** Run 归属校验：空归属 Run 属升级前旧数据，仅 ADMIN 可写。 */
    private void requireRunOwnership(RunLedgerEntity run, String userId) {
        if (run == null || userId == null) {
            return;
        }
        AuthenticatedUser current = UserRequestContext.current();
        OwnershipPolicy.requireAccess(userId, current == null ? null : current.getRole(), run.getUserId());
    }

    /**
     * 会话归属校验：调用方携带 userId 时按统一规则判断——本人放行、空归属仅管理员、
     * 他人按不存在处理；未携带 userId 的是服务端内部链路，沿用升级前行为不做归属判断。
     */
    private void requireSessionOwnership(SessionLedgerEntity session, String userId) {
        // 未携带用户的是服务端内部/升级前的本地链路；一旦携带用户就按统一归属规则校验。
        if (userId == null || session == null) {
            return;
        }
        AuthenticatedUser current = UserRequestContext.current();
        OwnershipPolicy.requireAccess(userId, current == null ? null : current.getRole(), session.getUserId());
    }

    /** 仅在 sessionId 有值时读取会话；供写侧归属校验与 touch 复用同一次查询结果。 */
    private SessionLedgerEntity findSession(String sessionId) {
        if (StringUtils.isBlank(sessionId)) {
            return null;
        }
        return sessionLedgerRepository.findBySessionId(sessionId).orElse(null);
    }

    /**
     * 归属校验使用的会话：既有 Run 自身带 sessionId 时优先使用它，只有没有既有 Run 或
     * Run 未记录 sessionId 时才回退 context.sessionId。
     *
     * <p>防止调用方传入自己的 session + 他人的 runId：归属必须按 Run 所在会话判断，
     * 不能因为 Run.userId 为空而用调用方会话的归属放行。</p>
     */
    private SessionLedgerEntity findOwnershipSession(RunLedgerEntity run, String contextSessionId,
                                                     SessionLedgerEntity contextSession) {
        if (run != null && StringUtils.isNotBlank(run.getSessionId())
                && !run.getSessionId().equals(contextSessionId)) {
            return findSession(run.getSessionId());
        }
        return contextSession;
    }

    /** Run 输入是不可被完成态覆盖的一等事实；ext.queryText 仅兼容升级前的旧记录。 */
    private String queryText(AgentContext context) {
        if (context == null || StringUtils.isBlank(context.getQuery())) {
            return null;
        }
        return context.getQuery();
    }

    private String effectiveQueryText(RunLedgerEntity run) {
        if (run == null) {
            return null;
        }
        if (StringUtils.isNotBlank(run.getQueryText())) {
            return run.getQueryText();
        }
        Map<String, Object> ext = run.getExt();
        Object legacyQuery = ext == null ? null : ext.get("queryText");
        String value = legacyQuery == null ? null : String.valueOf(legacyQuery);
        return StringUtils.isBlank(value) ? null : value;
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
                .userId(UserRequestContext.currentUserId())
                .triggerSource(triggerSource)
                .status("RECORDED")
                .startedAt(now)
                .idempotencyKey(String.join(":", "run", "implicit", defaultString(runId)))
                .createdAt(now)
                .updatedAt(now)
                .build());
    }
}
