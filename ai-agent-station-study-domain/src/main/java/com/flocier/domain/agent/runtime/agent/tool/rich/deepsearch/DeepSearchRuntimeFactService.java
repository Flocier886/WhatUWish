package com.flocier.domain.agent.runtime.agent.tool.rich.deepsearch;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeDescriptor;
import com.flocier.domain.agent.runtime.artifact.ArtifactRuntimeSource;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.event.ToolProgressPayload;
import com.flocier.domain.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.ledger.adapter.repository.IDeepSearchExecutionRepository;
import com.flocier.domain.ledger.adapter.repository.IRuntimeEventLedgerRepository;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.ledger.model.entity.DeepSearchExecutionEntity;
import com.flocier.domain.ledger.model.entity.RuntimeEventLedgerEntity;
import com.flocier.domain.ledger.model.entity.ToolInvocationLedgerEntity;
import lombok.RequiredArgsConstructor;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/**
 * DeepSearch 专属 SSE 协议到运行事实账本的事务边界。
 *
 * 每个上游阶段事件在此处完成协议校验、幂等判断、artifact 登记、事实追加和执行投影更新。
 * 只有事务提交成功后，才发布使用同一 presentation 的 Runtime SSE。
 */
@Service
@RequiredArgsConstructor
public class DeepSearchRuntimeFactService {

    private static final String EVENT_SCHEMA = "deep_search_event.v1";
    private static final int SUMMARY_LIMIT = 1200;
    private static final int ERROR_LIMIT = 1200;

    private static final Set<String> PHASES = Set.of(
            "research_started",
            "plan_completed",
            "iteration_started",
            "search_started",
            "search_completed",
            "source_selection_completed",
            "fetch_started",
            "fetch_completed",
            "evidence_verified",
            "coverage_reviewed",
            "artifact_created",
            "research_completed",
            "research_failed",
            "research_cancelled"
    );

    private static final Set<String> STATUSES = Set.of(
            "running",
            "completed",
            "partial_success",
            "failed",
            "cancelled"
    );

    private final IRuntimeEventLedgerRepository runtimeEventRepository;
    private final IDeepSearchExecutionRepository executionRepository;
    private final IArtifactLedgerRepository artifactRepository;
    private final RuntimeEventPublisher runtimeEventPublisher;
    private final RuntimeEventMapper runtimeEventMapper;
    private final DeepSearchPresentationMapper presentationMapper;

    @Transactional
    public void start(ToolInvocationLedgerEntity invocation, DeepSearchStartRequest request) {
        Instant now = Instant.now();
        String topic = stringValue(request.getPayload().get("topic"));
        String depth = StringUtils.defaultIfBlank(
                stringValue(request.getPayload().get("researchDepth")),
                "standard"
        );

        DeepSearchExecutionEntity entity = DeepSearchExecutionEntity.builder()
                .deepSearchExecutionId(UUID.randomUUID().toString())
                .toolInvocationId(invocation.getToolInvocationId())
                .runId(invocation.getRunId())
                .sessionId(invocation.getSessionId())
                .requestId(invocation.getRequestId())
                .queryText(topic)
                .researchMode(depth)
                .status("running")
                .lastSequenceNo(0)
                .versionNo(0L)
                .startedAt(now)
                .createdAt(now)
                .updatedAt(now)
                .build();
        executionRepository.save(entity);
    }

    @Transactional
    public EventHandlingResult accept(
            ToolInvocationLedgerEntity invocation,
            AgentContext context,
            DeepSearchStreamEvent event
    ) {
        validate(event, invocation);
        if (isDuplicate(invocation, event)) {
            return EventHandlingResult.duplicateResult();
        }
        rejectSequenceConflict(invocation, event);

        DeepSearchExecutionEntity execution = loadExecution(invocation);
        validateSequence(execution, event);
        bindPythonExecutionId(execution, event);

        ArtifactLedgerEntity artifact = registerArtifactIfPresent(invocation, event);
        registerRuntimeArtifact(context, invocation, artifact);
        DeepSearchPresentationMapper.DeepSearchPresentation presentation = presentationMapper.map(event);
        Instant now = Instant.now();
        RuntimeEventLedgerEntity fact = buildFact(invocation, event, artifact, presentation, now);

        runtimeEventRepository.save(fact);
        updateExecution(execution, event, artifact, now);
        publishAfterCommit(buildRuntimeEvent(invocation, context, event, fact, presentation));
        if (artifact != null) {
            publishAfterCommit(runtimeEventMapper.artifactCreated(artifact, agentId(context)));
        }
        return EventHandlingResult.persistedResult(fact);
    }

    @Transactional
    public void finish(
            ToolInvocationLedgerEntity invocation,
            DeepSearchFinalResult result,
            boolean success,
            String errorCode,
            String errorMessage
    ) {
        DeepSearchExecutionEntity execution = executionRepository
                .findByToolInvocationId(invocation.getToolInvocationId())
                .orElse(null);
        if (execution == null) {
            return;
        }

        Instant now = Instant.now();
        execution.setStatus(success
                ? StringUtils.defaultIfBlank(result == null ? null : result.getDeliveryDisposition(), "terminal_completed")
                : "failed");
        execution.setFinalSummary(limit(result == null ? null : result.getSummary(), 1800));
        execution.setErrorCode(success ? null : errorCode);
        execution.setErrorMessage(success ? null : limit(errorMessage, ERROR_LIMIT));
        execution.setFinishedAt(now);
        execution.setUpdatedAt(now);
        execution.setVersionNo(nextVersion(execution));
        executionRepository.update(execution);
    }

    public List<RuntimeEventLedgerEntity> readFacts(String toolInvocationId) {
        return runtimeEventRepository.findByToolInvocationIdOrderBySequenceNo(toolInvocationId);
    }

    private boolean isDuplicate(ToolInvocationLedgerEntity invocation, DeepSearchStreamEvent event) {
        return runtimeEventRepository
                .findByToolInvocationIdAndUpstreamEventId(
                        invocation.getToolInvocationId(),
                        event.getEventId()
                )
                .isPresent();
    }

    private void rejectSequenceConflict(ToolInvocationLedgerEntity invocation, DeepSearchStreamEvent event) {
        Optional<RuntimeEventLedgerEntity> conflict = runtimeEventRepository
                .findByToolInvocationIdAndSequenceNo(invocation.getToolInvocationId(), event.getSequence());
        if (conflict.isPresent()) {
            throw new DeepSearchStreamException(
                    "deep_search_event_sequence_conflict",
                    "DeepSearch 上游事件序号冲突"
            );
        }
    }

    private DeepSearchExecutionEntity loadExecution(ToolInvocationLedgerEntity invocation) {
        return executionRepository
                .findByToolInvocationId(invocation.getToolInvocationId())
                .orElseThrow(() -> new DeepSearchStreamException(
                        "deep_search_execution_missing",
                        "DeepSearch 专属执行记录不存在"
                ));
    }

    private void validateSequence(DeepSearchExecutionEntity execution, DeepSearchStreamEvent event) {
        int expectedSequence = execution.getLastSequenceNo() == null
                ? 1
                : execution.getLastSequenceNo() + 1;
        if (event.getSequence() != expectedSequence) {
            throw new DeepSearchStreamException(
                    "deep_search_event_sequence_gap",
                    "DeepSearch 上游事件顺序不连续"
            );
        }
    }

    private void bindPythonExecutionId(DeepSearchExecutionEntity execution, DeepSearchStreamEvent event) {
        if (StringUtils.isBlank(execution.getPythonExecutionId())) {
            execution.setPythonExecutionId(event.getExecutionId());
            return;
        }
        if (!execution.getPythonExecutionId().equals(event.getExecutionId())) {
            throw new DeepSearchStreamException(
                    "deep_search_execution_mismatch",
                    "DeepSearch 上游执行标识不一致"
            );
        }
    }

    private RuntimeEventLedgerEntity buildFact(
            ToolInvocationLedgerEntity invocation,
            DeepSearchStreamEvent event,
            ArtifactLedgerEntity artifact,
            DeepSearchPresentationMapper.DeepSearchPresentation presentation,
            Instant now
    ) {
        return RuntimeEventLedgerEntity.builder()
                .runtimeEventId(UUID.randomUUID().toString())
                .runId(invocation.getRunId())
                .sessionId(invocation.getSessionId())
                .requestId(invocation.getRequestId())
                .toolInvocationId(invocation.getToolInvocationId())
                .sequenceNo(event.getSequence())
                .upstreamEventId(event.getEventId())
                .eventType("deep_search_stage")
                .stage(event.getPhase())
                .status(event.getStatus())
                .occurredAt(event.getOccurredAt())
                .recordedAt(now)
                .message(limit(event.getSummary(), SUMMARY_LIMIT))
                .presentationKind(presentation.kind())
                .payloadSchemaVersion(presentation.schemaVersion())
                .payloadJson(JSON.toJSONString(presentation.data()))
                .artifactId(artifact == null ? null : artifact.getArtifactId())
                .errorCode(errorCode(event))
                .errorMessage(isFailed(event) ? limit(event.getSummary(), ERROR_LIMIT) : null)
                .createdAt(now)
                .updatedAt(now)
                .build();
    }

    private void updateExecution(
            DeepSearchExecutionEntity execution,
            DeepSearchStreamEvent event,
            ArtifactLedgerEntity artifact,
            Instant now
    ) {
        execution.setLastSequenceNo(event.getSequence());
        execution.setLastUpstreamEventId(event.getEventId());
        execution.setSchemaVersion(event.getSchemaVersion());
        execution.setStatus(event.getStatus());
        execution.setUpdatedAt(now);
        execution.setVersionNo(nextVersion(execution));
        if (artifact != null) {
            execution.setReportArtifactId(artifact.getArtifactId());
        }
        if (isTerminal(event)) {
            execution.setFinishedAt(now);
            if (isFailed(event)) {
                execution.setErrorCode(errorCode(event));
                execution.setErrorMessage(limit(event.getSummary(), ERROR_LIMIT));
            }
        }
        executionRepository.update(execution);
    }

    private RuntimeEventDraft buildRuntimeEvent(
            ToolInvocationLedgerEntity invocation,
            AgentContext context,
            DeepSearchStreamEvent event,
            RuntimeEventLedgerEntity fact,
            DeepSearchPresentationMapper.DeepSearchPresentation presentation
    ) {
        ToolProgressPayload payload = new ToolProgressPayload(
                fact.getRuntimeEventId(),
                invocation.getToolInvocationId(),
                invocation.getToolName(),
                event.getSequence(),
                event.getPhase(),
                event.getStatus(),
                fact.getMessage(),
                fact.getArtifactId(),
                presentation.kind(),
                presentation.schemaVersion(),
                presentation.data()
        );
        return RuntimeEventDraft.persistedToolProgress(
                fact.getRuntimeEventId(),
                event.getOccurredAt(),
                invocation.getSessionId(),
                invocation.getRunId(),
                invocation.getRequestId(),
                agentId(context),
                payload
        );
    }

    private void validate(DeepSearchStreamEvent event, ToolInvocationLedgerEntity invocation) {
        boolean invalid = event == null
                || !EVENT_SCHEMA.equals(event.getSchemaVersion())
                || StringUtils.isBlank(event.getEventId())
                || StringUtils.isBlank(event.getExecutionId())
                || event.getSequence() == null
                || event.getSequence() < 1
                || !PHASES.contains(event.getPhase())
                || !STATUSES.contains(event.getStatus())
                || event.getOccurredAt() == null
                || StringUtils.isBlank(event.getSummary())
                || event.getSummary().length() > SUMMARY_LIMIT
                || invocation == null
                || StringUtils.isBlank(invocation.getToolInvocationId());
        if (invalid) {
            throw new DeepSearchStreamException(
                    "deep_search_event_invalid",
                    "DeepSearch 上游阶段事件不符合受控协议"
            );
        }
    }

    private ArtifactLedgerEntity registerArtifactIfPresent(
            ToolInvocationLedgerEntity invocation,
            DeepSearchStreamEvent event
    ) {
        if (!"artifact_created".equals(event.getPhase())) {
            return null;
        }

        Object rawArtifact = event.getData() == null ? null : event.getData().get("artifact");
        if (!(rawArtifact instanceof Map<?, ?> descriptor)) {
            throw new DeepSearchStreamException(
                    "deep_search_artifact_invalid",
                    "DeepSearch artifact 事件缺少受控产物描述符"
            );
        }

        String artifactId = value(descriptor, "artifactId");
        String name = value(descriptor, "name");
        String artifactType = value(descriptor, "artifactType");
        String artifactRole = value(descriptor, "artifactRole");
        String visibility = value(descriptor, "visibility");
        String sourceType = value(descriptor, "sourceType");
        String sourceName = value(descriptor, "sourceName");
        String fileName = value(descriptor, "fileName");
        String storageRef = value(descriptor, "storageRef");
        String storageKey = value(descriptor, "storageKey");
        String storageType = value(descriptor, "storageType");
        String contentSummary = value(descriptor, "contentSummary");
        String mimeType = value(descriptor, "mimeType");
        Long fileSize = longValue(descriptor.get("fileSize"));
        if (StringUtils.isAnyBlank(
                artifactId,
                name,
                artifactType,
                artifactRole,
                visibility,
                sourceType,
                sourceName,
                fileName,
                storageRef,
                storageKey,
                storageType,
                contentSummary,
                mimeType
        ) || fileSize == null || fileSize < 0) {
            throw new DeepSearchStreamException(
                    "deep_search_artifact_invalid",
                    "DeepSearch artifact 描述符不完整"
            );
        }

        String idempotencyKey = "deep-search-artifact:"
                + invocation.getToolInvocationId()
                + ":"
                + artifactId;
        return artifactRepository.findByIdempotencyKey(idempotencyKey).orElseGet(() -> {
            Instant now = Instant.now();
            ArtifactLedgerEntity artifact = ArtifactLedgerEntity.builder()
                    .artifactId(artifactId)
                    .runId(invocation.getRunId())
                    .sessionId(invocation.getSessionId())
                    .requestId(invocation.getRequestId())
                    .traceId(invocation.getTraceId())
                    .toolInvocationId(invocation.getToolInvocationId())
                    .toolCallId(invocation.getToolCallId())
                    .artifactRole(artifactRole)
                    .visibility(visibility)
                    .sourceType(sourceType)
                    .sourceId(artifactId)
                    .sourceName(sourceName)
                    .artifactType(artifactType)
                    .artifactName(name)
                    .fileName(fileName)
                    .storageType(storageType)
                    .storageRef(storageRef)
                    .storageKey(storageKey)
                    .contentSummary(limit(contentSummary, SUMMARY_LIMIT))
                    .mimeType(mimeType)
                    .fileSize(fileSize)
                    .size(fileSize)
                    .fileHash(value(descriptor, "fileHash"))
                    .metadataJson(null)
                    .deleted(0)
                    .idempotencyKey(idempotencyKey)
                    .createdAt(now)
                    .updatedAt(now)
                    .build();
            artifactRepository.save(artifact);
            return artifact;
        });
    }

    private void registerRuntimeArtifact(
            AgentContext context,
            ToolInvocationLedgerEntity invocation,
            ArtifactLedgerEntity artifact
    ) {
        if (context == null || artifact == null || context.getArtifactRuntimeRegistry() == null) {
            return;
        }
        ArtifactRuntimeSource source = ArtifactRuntimeSource.builder()
                .runId(invocation.getRunId())
                .sessionId(invocation.getSessionId())
                .requestId(invocation.getRequestId())
                .traceId(invocation.getTraceId())
                .step(invocation.getStepNo())
                .toolCallId(invocation.getToolCallId())
                .toolName(invocation.getToolName())
                .build();
        ArtifactRuntimeDescriptor descriptor = ArtifactRuntimeDescriptor.builder()
                .artifactId(artifact.getArtifactId())
                .name(artifact.getArtifactName())
                .artifactType(artifact.getArtifactType())
                .artifactRole(artifact.getArtifactRole())
                .visibility(artifact.getVisibility())
                .sourceType(artifact.getSourceType())
                .sourceId(artifact.getSourceId())
                .sourceName(artifact.getSourceName())
                .fileName(artifact.getFileName())
                .storageType(artifact.getStorageType())
                .storageRef(artifact.getStorageRef())
                .storageKey(artifact.getStorageKey())
                .contentSummary(artifact.getContentSummary())
                .mimeType(artifact.getMimeType())
                .fileSize(artifact.getFileSize())
                .fileHash(artifact.getFileHash())
                .build();
        context.getArtifactRuntimeRegistry().register(source, descriptor);
    }

    private void publishAfterCommit(RuntimeEventDraft draft) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    runtimeEventPublisher.publish(draft);
                }
            });
            return;
        }
        runtimeEventPublisher.publish(draft);
    }

    private boolean isTerminal(DeepSearchStreamEvent event) {
        return "research_completed".equals(event.getPhase())
                || "research_failed".equals(event.getPhase())
                || "research_cancelled".equals(event.getPhase());
    }

    private boolean isFailed(DeepSearchStreamEvent event) {
        return "failed".equals(event.getStatus()) || "cancelled".equals(event.getStatus());
    }

    private String errorCode(DeepSearchStreamEvent event) {
        Object errorCode = event.getData() == null ? null : event.getData().get("errorCode");
        if (errorCode != null) {
            return limit(String.valueOf(errorCode), 120);
        }
        return isFailed(event) ? "deep_search_failed" : null;
    }

    private long nextVersion(DeepSearchExecutionEntity execution) {
        return (execution.getVersionNo() == null ? 0L : execution.getVersionNo()) + 1L;
    }

    private String agentId(AgentContext context) {
        Object agentId = context == null ? null : context.getAttribute("agentId");
        return agentId == null ? null : String.valueOf(agentId);
    }

    private String value(Map<?, ?> source, String key) {
        Object value = source.get(key);
        return value == null ? null : String.valueOf(value);
    }

    private Long longValue(Object value) {
        if (value instanceof Number number) {
            return number.longValue();
        }
        try {
            return value == null ? null : Long.valueOf(String.valueOf(value));
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private String stringValue(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private String limit(String value, int maxLength) {
        if (value == null) {
            return null;
        }
        return value.length() <= maxLength ? value : value.substring(0, maxLength);
    }

    public record EventHandlingResult(boolean duplicate, RuntimeEventLedgerEntity fact) {

        public static EventHandlingResult duplicateResult() {
            return new EventHandlingResult(true, null);
        }

        public static EventHandlingResult persistedResult(RuntimeEventLedgerEntity fact) {
            return new EventHandlingResult(false, fact);
        }
    }
}
