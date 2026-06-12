package com.flocier.domain.ledger.service;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.llm.message.LlmRequest;
import com.flocier.domain.agent.runtime.llm.response.LlmResponse;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.ledger.model.entity.LedgerFactEntity;
import com.flocier.domain.ledger.model.entity.LedgerFactQueryEntity;
import com.flocier.domain.ledger.model.entity.LedgerSessionQueryEntity;
import com.flocier.domain.ledger.model.entity.LedgerRunView;
import com.flocier.domain.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.ledger.model.vo.FactType;
import com.flocier.domain.ledger.model.vo.LedgerStatus;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;

@Service
@RequiredArgsConstructor
public class LedgerFactService {

    /** 新版多账本写入门面。 */
    private final LedgerRecordingService ledgerRecordingService;
    /** 新版多账本聚合查询门面。 */
    private final LedgerQueryService ledgerQueryService;

    /** 兼容旧入口：记录执行开始。 */
    public void recordRunStarted(AgentContext context, String agentId, String triggerSource) {
        ledgerRecordingService.recordRunStarted(context, agentId, triggerSource);
    }

    /** 兼容旧入口：记录执行结束。 */
    public void recordRunFinished(AgentContext context, String status, String summary, String errorCode, String errorMessage) {
        ledgerRecordingService.recordRunFinished(context, status, summary, errorCode, errorMessage);
    }

    /** 兼容旧入口：记录 Tool 调用。 */
    public void recordToolCall(AgentContext context, ToolInvokeRequest request, ToolExecutionResult result) {
        ledgerRecordingService.recordToolCall(context, request, result);
    }

    /** 兼容旧入口：记录 LLM 调用。 */
    public void recordLlmCall(LlmRequest request, LlmResponse response) {
        ledgerRecordingService.recordLlmCall(request, response);
    }

    /** 兼容旧入口：记录 ToolAsk 调用。 */
    public void recordToolAsk(ToolAskRequest request, ToolAskResponse response) {
        ledgerRecordingService.recordToolAsk(request, response);
    }

    /** 查询单个会话账本头信息。 */
    public Optional<SessionLedgerEntity> querySession(String sessionId) {
        return ledgerQueryService.querySession(sessionId);
    }

    /** 查询最近活跃会话列表。 */
    public List<SessionLedgerEntity> queryRecentSessions(LedgerSessionQueryEntity queryEntity) {
        return ledgerQueryService.queryRecentSessions(queryEntity);
    }

    /** 兼容旧查询：将多账本聚合视图转换为旧版统一事实视图。 */
    public List<LedgerFactEntity> query(LedgerFactQueryEntity queryEntity) {
        List<LedgerFactEntity> facts = new ArrayList<>();
        List<RunLedgerEntity> runs = ledgerQueryService.queryRuns(toRunQuery(queryEntity));
        for (RunLedgerEntity run : runs) {
            Optional<LedgerRunView> runViewOptional = ledgerQueryService.queryRunView(run.getRunId());
            if (runViewOptional.isEmpty()) {
                continue;
            }
            LedgerRunView runView = runViewOptional.get();
            facts.add(toRunFact(runView.getRun()));
            runView.getLlmInvocations().stream().map(this::toLlmFact).forEach(facts::add);
            runView.getToolInvocations().stream().map(this::toToolFact).forEach(facts::add);
            runView.getArtifacts().stream().map(this::toArtifactFact).forEach(facts::add);
        }
        return facts.stream()
                .filter(item -> queryEntity == null || queryEntity.getFactType() == null || item.getFactType() == queryEntity.getFactType())
                .filter(item -> queryEntity == null || queryEntity.getSourceType() == null || Objects.equals(queryEntity.getSourceType(), item.getSourceType()))
                .filter(item -> queryEntity == null || queryEntity.getStepNo() == null || Objects.equals(queryEntity.getStepNo(), item.getStepNo()))
                .filter(item -> queryEntity == null || queryEntity.getRequestId() == null || Objects.equals(queryEntity.getRequestId(), item.getRequestId()))
                .filter(item -> queryEntity == null || queryEntity.getSessionId() == null || Objects.equals(queryEntity.getSessionId(), item.getSessionId()))
                .filter(item -> queryEntity == null || queryEntity.getTraceId() == null || Objects.equals(queryEntity.getTraceId(), item.getTraceId()))
                .sorted(Comparator.comparing(LedgerFactEntity::getOccurredAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .limit(queryEntity == null || queryEntity.getLimit() == null || queryEntity.getLimit() <= 0 ? 100 : queryEntity.getLimit())
                .toList();
    }

    private com.flocier.domain.ledger.model.entity.LedgerRunQueryEntity toRunQuery(LedgerFactQueryEntity queryEntity) {
        if (queryEntity == null) {
            return com.flocier.domain.ledger.model.entity.LedgerRunQueryEntity.builder().limit(100).build();
        }
        return com.flocier.domain.ledger.model.entity.LedgerRunQueryEntity.builder()
                .sessionId(queryEntity.getSessionId())
                .requestId(queryEntity.getRequestId())
                .traceId(queryEntity.getTraceId())
                .limit(queryEntity.getLimit())
                .build();
    }

    private LedgerFactEntity toRunFact(RunLedgerEntity run) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("status", run.getStatus());
        payload.put("errorCode", run.getErrorCode());
        payload.put("errorMessage", run.getErrorMessage());
        return LedgerFactEntity.builder()
                .factId(run.getRunId())
                .factType(FactType.AGENT_EVENT)
                .subjectId(run.getSessionId())
                .subjectType("session")
                .sourceId(run.getRunId())
                .sourceType("run")
                .bizId(run.getRunId())
                .requestId(run.getRequestId())
                .sessionId(run.getSessionId())
                .traceId(run.getTraceId())
                .componentCode(run.getAgentId())
                .inputSummary(run.getTriggerSource())
                .outputSummary(run.getSummary())
                .payload(payload)
                .status(mapStatus(run.getStatus()))
                .idempotencyKey(run.getIdempotencyKey())
                .occurredAt(run.getStartedAt())
                .createdAt(run.getCreatedAt())
                .updatedAt(run.getUpdatedAt())
                .ext(copyExt(run.getExt()))
                .build();
    }

    private LedgerFactEntity toLlmFact(LlmInvocationLedgerEntity item) {
        return LedgerFactEntity.builder()
                .factId(item.getLlmInvocationId())
                .factType(FactType.LLM_CALL)
                .subjectId(item.getSessionId())
                .subjectType("session")
                .sourceId(item.getRequestId())
                .sourceType("llm")
                .bizId(item.getRunId())
                .requestId(item.getRequestId())
                .sessionId(item.getSessionId())
                .traceId(item.getTraceId())
                .stepNo(item.getStepNo())
                .providerCode(item.getProvider())
                .componentCode(item.getModel())
                .inputSummary(item.getRequestSummary())
                .outputSummary(item.getResponseSummary())
                .payload(copyExt(item.getExt()))
                .artifactRef(item.getArtifactRef())
                .usageType("token")
                .usageQuantity(item.getTotalTokens() == null ? null : item.getTotalTokens().longValue())
                .status(mapStatus(item.getStatus()))
                .idempotencyKey(item.getIdempotencyKey())
                .occurredAt(item.getStartedAt())
                .createdAt(item.getCreatedAt())
                .updatedAt(item.getUpdatedAt())
                .ext(copyExt(item.getExt()))
                .build();
    }

    private LedgerFactEntity toToolFact(ToolInvocationLedgerEntity item) {
        return LedgerFactEntity.builder()
                .factId(item.getToolInvocationId())
                .factType(FactType.TOOL_CALL)
                .subjectId(item.getSessionId())
                .subjectType("session")
                .sourceId(item.getToolInvocationId())
                .sourceType(item.getToolType())
                .bizId(item.getRunId())
                .requestId(item.getRequestId())
                .sessionId(item.getSessionId())
                .traceId(item.getTraceId())
                .stepNo(item.getStepNo())
                .componentCode(item.getToolName())
                .inputSummary(item.getRequestSummary())
                .outputSummary(item.getResponseSummary())
                .payload(copyExt(item.getExt()))
                .artifactRef(item.getArtifactRef())
                .usageType("tool_call")
                .usageQuantity(1L)
                .status(mapStatus(item.getStatus()))
                .idempotencyKey(item.getIdempotencyKey())
                .occurredAt(item.getFinishedAt())
                .createdAt(item.getCreatedAt())
                .updatedAt(item.getUpdatedAt())
                .ext(copyExt(item.getExt()))
                .build();
    }

    private LedgerFactEntity toArtifactFact(ArtifactLedgerEntity item) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("storageType", item.getStorageType());
        payload.put("storageRef", item.getStorageRef());
        payload.put("mimeType", item.getMimeType());
        payload.put("size", item.getSize());
        return LedgerFactEntity.builder()
                .factId(item.getArtifactId())
                .factType(FactType.ARTIFACT)
                .subjectId(item.getSessionId())
                .subjectType("session")
                .sourceId(item.getSourceId())
                .sourceType(item.getSourceType())
                .bizId(item.getRunId())
                .requestId(item.getRequestId())
                .sessionId(item.getSessionId())
                .traceId(item.getTraceId())
                .componentCode(item.getArtifactType())
                .inputSummary(item.getArtifactName())
                .outputSummary(item.getContentSummary())
                .payload(payload)
                .artifactRef(item.getStorageRef())
                .status(LedgerStatus.RECORDED)
                .idempotencyKey(item.getIdempotencyKey())
                .occurredAt(item.getCreatedAt())
                .createdAt(item.getCreatedAt())
                .updatedAt(item.getUpdatedAt())
                .ext(copyExt(item.getExt()))
                .build();
    }

    private LedgerStatus mapStatus(String status) {
        if ("COMPLETED".equalsIgnoreCase(status) || "SUCCESS".equalsIgnoreCase(status) || "RECORDED".equalsIgnoreCase(status)) {
            return LedgerStatus.RECORDED;
        }
        if ("FAILED".equalsIgnoreCase(status) || "ERROR".equalsIgnoreCase(status)) {
            return LedgerStatus.ADJUSTED;
        }
        return LedgerStatus.RECORDED;
    }

    private Map<String, Object> copyExt(Map<String, Object> ext) {
        return ext == null ? new LinkedHashMap<>() : new LinkedHashMap<>(ext);
    }
}
