package com.flocier.domain.agent.runtime.event;

import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFileMapper;
import com.flocier.domain.agent.artifact.view.ArtifactViewFactory;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.ArtifactReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.CancelledReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.CompletedReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.FailedReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.LlmReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.ReplayEntryMetadata;
import com.flocier.domain.agent.ledger.model.replay.ReplayTimelineEntry;
import com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.agent.ledger.model.replay.ToolReplayEntry;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRepository;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** 将领域回放时间线显式转换为前端可消费的 Runtime Event v1。 */
@Slf4j
@Component
public class RuntimeReplayEventMapper {

    /** HITL 关闭或缺表时回退桌面等待语义，旧 replay 不因新字段失败。 */
    @Value("${hitl.enabled:false}")
    private boolean hitlEnabled;
    @Autowired(required = false)
    private UserInputRequestRepository userInputRequestRepository;

    private static final String MISSING_SUMMARY = "该次执行未记录可读的最终结论。";
    private static final String MISSING_OBSERVATION = "该工具调用未记录可展示的 observation。";

    public RuntimeReplayProjection project(RunLedgerEntity run, RunReplayTimeline timeline) {
        List<ReplayTimelineEntry> entries;
        if (timeline == null || timeline.getEntries() == null) {
            entries = List.of();
        } else {
            entries = timeline.getEntries().stream().filter(item -> item != null)
                    .sorted(Comparator.comparingInt((ReplayTimelineEntry item) -> item.getMetadata().getSequence())
                            .thenComparing(item -> item.getMetadata().getEventId()))
                    .toList();
        }
        boolean failed = isFailed(run) || entries.stream().anyMatch(FailedReplayEntry.class::isInstance);
        boolean cancelled = isCancelled(run) || entries.stream().anyMatch(CancelledReplayEntry.class::isInstance);
        Map<String, List<String>> artifactIdsByTool = artifactIdsByTool(entries);
        List<String> artifactIds = entries.stream().filter(ArtifactReplayEntry.class::isInstance)
                .map(ArtifactReplayEntry.class::cast).map(ArtifactReplayEntry::getArtifactId)
                .filter(StringUtils::hasText).distinct().toList();
        // completed 条目携带落盘的权威主交付；完全没有 completed 条目时才回退到第一个仍可访问的回放入口。
        String primaryArtifactId = primaryArtifactId(entries, run, failed);
        List<RuntimeEvent> events = new ArrayList<>();
        boolean[] incomplete = {isMissingIdentity(run)};
        long[] sequence = {0};
        boolean terminal = false;

        for (ReplayTimelineEntry entry : entries) {
            if (entry instanceof CompletedReplayEntry && (failed || cancelled)) {
                continue;
            }
            if (entry instanceof CompletedReplayEntry && !isCompleted(run)) {
                incomplete[0] = true;
                continue;
            }
            if (entry instanceof LlmReplayEntry llm) {
                events.addAll(llmEvents(run, llm, incomplete, sequence));
                continue;
            }
            if (entry instanceof ToolReplayEntry tool) {
                events.addAll(toolEvents(run, tool, artifactIdsByTool, incomplete, sequence));
                continue;
            }
            RuntimeEvent event = mapEntry(run, entry, artifactIdsByTool, artifactIds, primaryArtifactId,
                    incomplete, nextSequence(sequence));
            if (event == null) {
                continue;
            }
            if (event.isTerminal()) {
                if (terminal) {
                    incomplete[0] = true;
                    continue;
                }
                terminal = true;
            }
            events.add(event);
        }

        if (!terminal && failed) {
            events.add(failedFallback(run, nextSequence(sequence), incomplete));
        } else if (!terminal && cancelled) {
            events.add(cancelledFallback(run, nextSequence(sequence)));
        } else if (!terminal && isCompleted(run)) {
            events.add(completedFallback(run, artifactIds, primaryArtifactId, nextSequence(sequence), incomplete));
        } else if (!terminal && isWaiting(run)) {
            events.add(fallbackEvent(run, "waiting:user-input", nextSequence(sequence),
                    RuntimeEventType.RUN_WAITING_USER_INPUT, replayWaitingPayload(run)));
        } else if (!terminal) {
            incomplete[0] = true;
        }
        // 因停止而 CANCELLED 的 HITL Run：保留停止前的问题快照，并置于 RUN_CANCELLED 之前。
        if (cancelled) {
            events = withStoppedWaitingSnapshot(run, events);
        }
        return new RuntimeReplayProjection(List.copyOf(events), incomplete[0]);
    }

    /**
     * 停止后的回放补一个问题快照，供前端只读展示“Agent 问了什么”。
     * 已有 waiting 事件时不重复；无 HITL 请求时保持桌面接管语义。
     */
    private List<RuntimeEvent> withStoppedWaitingSnapshot(RunLedgerEntity run, List<RuntimeEvent> events) {
        if (events.stream().anyMatch(event -> event.getEventType() == RuntimeEventType.RUN_WAITING_USER_INPUT)) {
            return events;
        }
        UserInputRequestRecord request = latestUserInput(run);
        if (request == null) return events;
        int cancelIndex = -1;
        for (int index = 0; index < events.size(); index++) {
            if (events.get(index).getEventType() == RuntimeEventType.RUN_CANCELLED) {
                cancelIndex = index;
                break;
            }
        }
        if (cancelIndex < 0) return events;
        RuntimeEvent waiting = new RuntimeEvent(RuntimeEvent.SCHEMA_VERSION_V1,
                "history:" + runId(run) + ":waiting:user-input", 1,
                RuntimeEventType.RUN_WAITING_USER_INPUT,
                request.getCreatedAt() != null ? request.getCreatedAt() : occurredAt(null, run),
                sessionId(run), runId(run), requestId(run), agentId(run),
                RunWaitingUserInputPayload.from(request));
        List<RuntimeEvent> combined = new ArrayList<>(events);
        combined.add(cancelIndex, waiting);
        return resequence(combined);
    }

    private List<RuntimeEvent> resequence(List<RuntimeEvent> events) {
        List<RuntimeEvent> result = new ArrayList<>(events.size());
        long sequence = 0;
        for (RuntimeEvent event : events) {
            result.add(new RuntimeEvent(event.getSchemaVersion(), event.getEventId(), ++sequence,
                    event.getEventType(), event.getOccurredAt(), event.getSessionId(), event.getRunId(),
                    event.getRequestId(), event.getAgentId(), event.getPayload()));
        }
        return List.copyOf(result);
    }

    private RuntimeEvent mapEntry(RunLedgerEntity run, ReplayTimelineEntry entry,
                                  Map<String, List<String>> artifactIdsByTool, List<String> artifactIds,
                                  String primaryArtifactId, boolean[] incomplete, long sequence) {
        if (entry instanceof ArtifactReplayEntry artifact) {
            return artifactEvent(run, artifact, primaryArtifactId, sequence);
        }
        if (entry instanceof CompletedReplayEntry completed) {
            return event(run, completed.getMetadata(), sequence, RuntimeEventType.RUN_COMPLETED,
                    new RunCompletedPayload("COMPLETED", RuntimeEventToolPresentation.summary(
                            requiredText(completed.getSummary(), MISSING_SUMMARY, incomplete)),
                            artifactIds, completed.getArtifactSelection(), completed.getPrimaryArtifactId()));
        }
        if (entry instanceof FailedReplayEntry failed) {
            return event(run, failed.getMetadata(), sequence, RuntimeEventType.RUN_FAILED,
                    new RunFailedPayload("FAILED", failed.getErrorCode(),
                            requiredText(failed.getErrorMessage(), "运行失败，但未记录具体错误。", incomplete)));
        }
        if (entry instanceof CancelledReplayEntry) {
            return event(run, entry.getMetadata(), sequence, RuntimeEventType.RUN_CANCELLED,
                    new RunCancelledPayload("CANCELLED", "运行已由用户停止"));
        }
        incomplete[0] = true;
        return null;
    }

    /**
     * 一个 LlmReplayEntry 可能产生 reasoning + response 两个事件。
     * 旧数据没有 toolCallCount，空正文仍按旧行为补空事件并标记 dataIncomplete；
     * 新数据的纯工具轮没有正文时不发空事件。
     */
    private List<RuntimeEvent> llmEvents(RunLedgerEntity run, LlmReplayEntry llm,
                                         boolean[] incomplete, long[] sequence) {
        List<RuntimeEvent> events = new ArrayList<>();
        String invocationId = value(llm.getLlmInvocationId(), "unknown-llm");
        if (llm.isFailed()) {
            events.add(event(run, llm.getMetadata(), nextSequence(sequence), RuntimeEventType.LLM_FAILED,
                    new LlmFailedPayload(invocationId, llm.getStepNo(), llm.getModel(), llm.getScene(),
                            llm.getStatus(), llm.getErrorCode(),
                            requiredText(llm.getErrorMessage(), "模型调用失败，但未记录具体错误。", incomplete),
                            llm.getLatencyMs()), ":failed"));
            return List.copyOf(events);
        }
        if (StringUtils.hasText(llm.getReasoning())) {
            // replay 的思考耗时复用账本 latencyMs；旧账本缺失或负值时保持 null。
            events.add(event(run, llm.getMetadata(), nextSequence(sequence), RuntimeEventType.LLM_REASONING,
                    new LlmResponsePayload(invocationId, llm.getStepNo(), llm.getModel(), "llm_reasoning",
                            RuntimeEventToolPresentation.summary(llm.getReasoning()), null,
                            nonNegative(llm.getLatencyMs())), ":reasoning"));
        }
        String text = llm.getText();
        Integer toolCallCount = llm.getToolCallCount();
        if (StringUtils.hasText(text)) {
            events.add(event(run, llm.getMetadata(), nextSequence(sequence), RuntimeEventType.LLM_RESPONSE,
                    new LlmResponsePayload(invocationId, llm.getStepNo(), llm.getModel(), llm.getScene(),
                            RuntimeEventToolPresentation.summary(text), toolCallCount)));
            return List.copyOf(events);
        }
        if (toolCallCount == null) {
            // 旧事件未知 toolCallCount：保留空正文兼容事件，并标记数据不完整。
            incomplete[0] = true;
            events.add(event(run, llm.getMetadata(), nextSequence(sequence), RuntimeEventType.LLM_RESPONSE,
                    new LlmResponsePayload(invocationId, llm.getStepNo(), llm.getModel(), llm.getScene(), "", null)));
        }
        return List.copyOf(events);
    }

    private List<RuntimeEvent> toolEvents(RunLedgerEntity run, ToolReplayEntry tool,
                                          Map<String, List<String>> artifactIdsByTool,
                                          boolean[] incomplete, long[] sequence) {
        String toolInvocationId = value(tool.getToolInvocationId(), "unknown-tool-invocation");
        String toolName = requiredText(tool.getToolName(), "unknown_tool", incomplete);
        String association = value(tool.getAssociation(), "ORPHAN");
        if (tool.getStartedAt() == null) {
            incomplete[0] = true;
        }
        List<RuntimeEvent> events = new ArrayList<>();
        events.add(toolEvent(run, tool, nextSequence(sequence), "tool:" + toolInvocationId + ":started",
                occurredAt(tool.getStartedAt(), run), RuntimeEventType.TOOL_STARTED,
                new ToolStartedPayload(toolInvocationId, tool.getToolCallId(), tool.getLlmInvocationId(), tool.getStepNo(),
                        tool.getDispatchOrder(), toolName, "RUNNING", association,
                        ToolEventSummary.clean(tool.getArgumentsSummary()))));

        String status = terminalToolStatus(tool.getStatus(), tool.getFinishedAt(), incomplete);
        if (status == null) {
            if (isTerminal(run)) {
                incomplete[0] = true;
            }
            return List.copyOf(events);
        }
        events.add(toolEvent(run, tool, nextSequence(sequence), tool.getMetadata().getEventId(),
                occurredAt(tool.getFinishedAt(), run), RuntimeEventType.TOOL_RESULT,
                new ToolResultPayload(toolInvocationId, tool.getToolCallId(), tool.getLlmInvocationId(), tool.getStepNo(),
                        tool.getDispatchOrder(), toolName, status, association,
                        ToolEventSummary.clean(tool.getArgumentsSummary()),
                        tool.getResultSummary(), tool.getToolResult(), tool.isToolResultTruncated(),
                        RuntimeEventToolPresentation.observation(toolName, status,
                                requiredText(tool.getObservation(), MISSING_OBSERVATION, incomplete)),
                        tool.getErrorCode(), RuntimeEventToolPresentation.errorMessage(tool.getErrorMessage()),
                        artifactIdsByTool.getOrDefault(toolInvocationId, List.of()), tool.getPresentation())));
        return List.copyOf(events);
    }

    private RuntimeEvent toolEvent(RunLedgerEntity run, ToolReplayEntry tool, long sequence, String eventId,
                                   Instant occurredAt, RuntimeEventType type, RuntimeEventPayload payload) {
        return new RuntimeEvent(RuntimeEvent.SCHEMA_VERSION_V1,
                "history:" + runId(run) + ":" + value(eventId, type.name().toLowerCase(Locale.ROOT)), sequence,
                type, occurredAt, sessionId(run), runId(run), requestId(run), agentId(run), payload);
    }

    private String terminalToolStatus(String status, Instant finishedAt, boolean[] incomplete) {
        if ("RUNNING".equalsIgnoreCase(status) || "IN_PROGRESS".equalsIgnoreCase(status)) {
            return null;
        }
        if (!StringUtils.hasText(status)) {
            if (finishedAt == null) {
                return null;
            }
            incomplete[0] = true;
            return "FAILED";
        }
        if ("SUCCESS".equalsIgnoreCase(status) || "SUCCEEDED".equalsIgnoreCase(status)
                || "RECORDED".equalsIgnoreCase(status) || "WAITING_USER_INPUT".equalsIgnoreCase(status)) {
            return "SUCCEEDED";
        }
        if ("PARTIAL_SUCCESS".equalsIgnoreCase(status) || "PARTIAL-SUCCESS".equalsIgnoreCase(status)
                || "SKIPPED".equalsIgnoreCase(status)) {
            return "PARTIAL_SUCCESS";
        }
        return "FAILED";
    }

    private RuntimeEvent artifactEvent(RunLedgerEntity run, ArtifactReplayEntry artifact,
                                       String primaryArtifactId, long sequence) {
        ArtifactDeliveryFile delivery = ArtifactDeliveryFileMapper.fromReplay(artifact);
        String artifactId = value(delivery.getArtifactId(), "unknown-artifact");
        // 与实时 artifactCreated 使用同一规则；旧条目没有 sourceId 时仍退回 artifactId。
        String reference = firstNonBlank(artifact.getSourceId(), artifactId);
        return event(run, artifact.getMetadata(), sequence, RuntimeEventType.ARTIFACT_CREATED,
                new ArtifactCreatedPayload(artifactId, reference, value(delivery.getName(), "未命名产物"),
                        value(delivery.getArtifactType(), "artifact"), delivery.getMimeType(), delivery.getSize(), delivery.getSummary(),
                        visibility(artifact.getVisibility()), value(artifact.getToolInvocationId(), artifact.getSourceToolInvocationId()),
                        delivery.getSourceStage(), delivery.getAccessState().name(),
                        delivery.getPreview(), delivery.isPreviewSupported(), delivery.isDownloadSupported(),
                        ArtifactViewFactory.fromReplay(artifact, delivery, reference, primaryArtifactId,
                                run == null ? null : run.getQueryText())));
    }

    private RuntimeEvent completedFallback(RunLedgerEntity run, List<String> artifactIds, String primaryArtifactId,
                                           long sequence, boolean[] incomplete) {
        incomplete[0] = true;
        return fallbackEvent(run, "final:fallback", sequence, RuntimeEventType.RUN_COMPLETED,
                new RunCompletedPayload("COMPLETED", RuntimeEventToolPresentation.summary(
                        value(run == null ? null : run.getSummary(), MISSING_SUMMARY)), artifactIds, "fallback",
                        primaryArtifactId));
    }

    /** 取消是完整可读的终态；缺少取消条目只补终态事件，不污染 dataIncomplete。 */
    private RuntimeEvent cancelledFallback(RunLedgerEntity run, long sequence) {
        return fallbackEvent(run, "cancel:fallback", sequence, RuntimeEventType.RUN_CANCELLED,
                new RunCancelledPayload("CANCELLED", "运行已由用户停止"));
    }

    private RuntimeEvent failedFallback(RunLedgerEntity run, long sequence, boolean[] incomplete) {
        incomplete[0] = true;
        return fallbackEvent(run, "failure:fallback", sequence, RuntimeEventType.RUN_FAILED,
                new RunFailedPayload("FAILED", run == null ? null : run.getErrorCode(),
                        value(run == null ? null : run.getErrorMessage(), "运行失败，但未记录具体错误。")));
    }

    private RuntimeEvent event(RunLedgerEntity run, ReplayEntryMetadata metadata, long sequence,
                               RuntimeEventType type, RuntimeEventPayload payload) {
        return event(run, metadata, sequence, type, payload, "");
    }

    /** 同一 LlmReplayEntry 的 reasoning/response 共用一个 metadata eventId，必须加后缀区分。 */
    private RuntimeEvent event(RunLedgerEntity run, ReplayEntryMetadata metadata, long sequence,
                               RuntimeEventType type, RuntimeEventPayload payload, String eventIdSuffix) {
        return new RuntimeEvent(RuntimeEvent.SCHEMA_VERSION_V1,
                "history:" + runId(run) + ":" + value(metadata.getEventId(), type.name().toLowerCase(Locale.ROOT))
                        + eventIdSuffix, sequence,
                type, occurredAt(metadata.getOccurredAt(), run), sessionId(run), runId(run), requestId(run), agentId(run), payload);
    }

    private String primaryArtifactId(List<ReplayTimelineEntry> entries, RunLedgerEntity run, boolean failed) {
        if (failed || !isCompleted(run)) {
            return null;
        }
        boolean hasCompleted = entries.stream().anyMatch(CompletedReplayEntry.class::isInstance);
        if (hasCompleted) {
            return entries.stream().filter(CompletedReplayEntry.class::isInstance)
                    .map(CompletedReplayEntry.class::cast).map(CompletedReplayEntry::getPrimaryArtifactId)
                    .filter(StringUtils::hasText).findFirst().orElse(null);
        }
        // 仅剩旧时间线时按回放顺序回退；软删除/存储缺失的产物不能充当主交付。
        return entries.stream().filter(ArtifactReplayEntry.class::isInstance)
                .map(ArtifactReplayEntry.class::cast)
                .filter(entry -> "AVAILABLE".equalsIgnoreCase(entry.getAccessState()))
                .map(ArtifactReplayEntry::getArtifactId).filter(StringUtils::hasText)
                .findFirst().orElse(null);
    }

    /** 回放等待事件带出问题快照；旧归档或开关关闭时保持桌面语义。 */
    private RunWaitingUserInputPayload replayWaitingPayload(RunLedgerEntity run) {
        List<UserInputRequestRecord> records = userInputRecords(run);
        return records.isEmpty() ? new RunWaitingUserInputPayload() : RunWaitingUserInputPayload.from(records);
    }

    /** 停止快照只补最近一条提问；HITL 关闭、缺表或无记录时返回 null。 */
    private UserInputRequestRecord latestUserInput(RunLedgerEntity run) {
        return RunWaitingUserInputPayload.select(userInputRecords(run));
    }

    /** HITL 关闭、缺表或读取失败时返回空列表，调用方回退桌面语义。 */
    private List<UserInputRequestRecord> userInputRecords(RunLedgerEntity run) {
        if (!hitlEnabled || userInputRequestRepository == null || run == null
                || !StringUtils.hasText(run.getRunId())) {
            return List.of();
        }
        try {
            List<UserInputRequestRecord> records = userInputRequestRepository.listByRunId(run.getRunId());
            return records == null ? List.of() : records;
        } catch (RuntimeException failure) {
            log.warn("回放等待用户输入 payload 读取失败，回退桌面语义, runId={}, errorType={}",
                    run.getRunId(), failure.getClass().getSimpleName());
            return List.of();
        }
    }

    private RuntimeEvent fallbackEvent(RunLedgerEntity run, String suffix, long sequence,
                                       RuntimeEventType type, RuntimeEventPayload payload) {
        return new RuntimeEvent(RuntimeEvent.SCHEMA_VERSION_V1, "history:" + runId(run) + ":" + suffix, sequence,
                type, occurredAt(null, run), sessionId(run), runId(run), requestId(run), agentId(run), payload);
    }

    private Map<String, List<String>> artifactIdsByTool(List<ReplayTimelineEntry> entries) {
        Map<String, List<String>> result = new LinkedHashMap<>();
        for (ReplayTimelineEntry entry : entries) {
            if (!(entry instanceof ArtifactReplayEntry artifact) || !StringUtils.hasText(artifact.getToolInvocationId())
                    || !StringUtils.hasText(artifact.getArtifactId())) {
                continue;
            }
            result.computeIfAbsent(artifact.getToolInvocationId(), ignored -> new ArrayList<>()).add(artifact.getArtifactId());
        }
        return result;
    }

    private long nextSequence(long[] current) { return ++current[0]; }
    private boolean isFailed(RunLedgerEntity run) { return run != null && "FAILED".equalsIgnoreCase(run.getStatus()); }
    private boolean isCompleted(RunLedgerEntity run) {
        return run != null && ("COMPLETED".equalsIgnoreCase(run.getStatus()) || "SUCCESS".equalsIgnoreCase(run.getStatus()));
    }
    private boolean isWaiting(RunLedgerEntity run) {
        return run != null && "WAITING_USER_INPUT".equalsIgnoreCase(run.getStatus());
    }
    private boolean isCancelled(RunLedgerEntity run) {
        return run != null && "CANCELLED".equalsIgnoreCase(run.getStatus());
    }
    private boolean isTerminal(RunLedgerEntity run) {
        return isCompleted(run) || isFailed(run) || isWaiting(run) || isCancelled(run);
    }
    private boolean isMissingIdentity(RunLedgerEntity run) {
        return run == null || !StringUtils.hasText(run.getSessionId()) || !StringUtils.hasText(run.getRunId())
                || !StringUtils.hasText(run.getRequestId()) || !StringUtils.hasText(run.getAgentId());
    }
    private Instant occurredAt(Instant occurredAt, RunLedgerEntity run) {
        if (occurredAt != null) return occurredAt;
        if (run != null && run.getFinishedAt() != null) return run.getFinishedAt();
        if (run != null && run.getStartedAt() != null) return run.getStartedAt();
        return Instant.EPOCH;
    }
    private String sessionId(RunLedgerEntity run) { return value(run == null ? null : run.getSessionId(), "unknown-session"); }
    private String runId(RunLedgerEntity run) { return value(run == null ? null : run.getRunId(), "unknown-run"); }
    private String requestId(RunLedgerEntity run) { return value(run == null ? null : run.getRequestId(), runId(run)); }
    private String agentId(RunLedgerEntity run) { return value(run == null ? null : run.getAgentId(), "unknown-agent"); }
    private String requiredText(String value, String fallback, boolean[] incomplete) {
        if (StringUtils.hasText(value)) return value;
        incomplete[0] = true;
        return fallback;
    }
    private String firstNonBlank(String first, String second) {
        return StringUtils.hasText(first) ? first : second;
    }
    private String visibility(String value) { return "visible".equalsIgnoreCase(value) ? "VISIBLE" : "RESTRICTED"; }
    private String value(String value, String fallback) { return StringUtils.hasText(value) ? value : fallback; }
    private Long nonNegative(Long value) { return value == null || value < 0L ? null : value; }
}
