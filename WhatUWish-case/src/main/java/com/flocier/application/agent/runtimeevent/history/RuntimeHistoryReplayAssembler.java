package com.flocier.application.agent.runtimeevent.history;

import com.flocier.application.agent.runtimeevent.history.dto.ContextUsageDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RunTokenSummaryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeHistoryEventDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRepository;
import com.flocier.domain.agent.runtime.event.DesktopControlPayload;
import com.flocier.domain.agent.runtime.event.InputFilePayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventToolPresentation;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.RunSupersededPayload;
import com.flocier.domain.agent.runtime.event.RuntimeReplayAssembler;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeReplayProjection;
import com.flocier.domain.agent.file.ConversationFileRecord;
import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.agent.ledger.service.replay.rich.RichRuntimeReplayProjectorRegistry;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

/**
 * 历史 Run 的回放投影：把执行事实、桌面接管与输入文件合并为前端可见事件。
 *
 * <p>不承担会话列表与归属校验；那些属于 {@link RuntimeHistoryQueryService} 的查询边界。</p>
 */
@Service
@RequiredArgsConstructor
public class RuntimeHistoryReplayAssembler {

    private final RuntimeReplayEventMapper replayEventMapper;
    private final RichRuntimeReplayProjectorRegistry richRuntimeReplayProjectorRegistry;
    private final RuntimeReplayAssembler runtimeReplayAssembler;
    private final IArtifactLedgerRepository artifactLedgerRepository;
    private final ConversationFileRepository conversationFileRepository;
    @Autowired(required = false)
    private DesktopControlRepository desktopControlRepository;

    /** 组装单个 Run 的回放视图；输入事件只在调用方完成文件令牌校验后请求。 */
    public RuntimeRunReplayDTO toRun(RunLedgerEntity run, RunReplayTimeline replay, boolean includeInputs) {
        return toRun(run, replay, includeInputs, List.of());
    }

    /**
     * 组装单个 Run 的回放视图，并用 invocation 账本重建 contextUsage/tokenSummary。
     * 旧调用方没有 invocation 时保持 null（不伪造用量）。
     */
    public RuntimeRunReplayDTO toRun(RunLedgerEntity run, RunReplayTimeline replay, boolean includeInputs,
                                     List<LlmInvocationLedgerEntity> invocations) {
        RuntimeReplayProjection projection = runtimeReplayAssembler.assemble(
                run,
                replayEventMapper.project(run, replay),
                richRuntimeReplayProjectorRegistry.project(run)
        );
        String task = queryText(run);
        boolean dataIncomplete = projection.isDataIncomplete() || !StringUtils.hasText(task);
        List<RuntimeEvent> events = new ArrayList<>(projection.getEvents());
        if (desktopControlRepository != null) {
            var controls = desktopControlRepository.listBySessionId(run.getSessionId()).stream()
                    .filter(item -> run.getRunId().equals(item.getSourceRunId())).toList();
            if (!controls.isEmpty()) {
                List<RuntimeEvent> combined = new ArrayList<>();
                long sequence = 0;
                for (RuntimeEvent event : events) {
                    if (event.getEventType() == RuntimeEventType.RUN_WAITING_USER_INPUT) {
                        for (var control : controls) {
                            combined.add(new RuntimeEvent(RuntimeEvent.SCHEMA_VERSION_V1,
                                    "history:" + run.getRunId() + ":desktop:" + control.getControlId(), ++sequence,
                                    RuntimeEventType.DESKTOP_CONTROL, run.getFinishedAt(), run.getSessionId(),
                                    run.getRunId(), run.getRequestId(), run.getAgentId(),
                                    DesktopControlPayload.replay(control)));
                        }
                    }
                    combined.add(new RuntimeEvent(event.getSchemaVersion(), event.getEventId(), ++sequence,
                            event.getEventType(), event.getOccurredAt(), event.getSessionId(), event.getRunId(),
                            event.getRequestId(), event.getAgentId(), event.getPayload()));
                }
                events = combined;
            }
        }
        // 输入事件只能在控制器通过文件令牌校验后投影；状态按当前会话文件记录重新计算。
        if (includeInputs) {
            List<ArtifactLedgerEntity> inputs = artifactLedgerRepository.findByRunId(run.getRunId()).stream()
                    .filter(item -> "input".equalsIgnoreCase(item.getArtifactRole())
                            && "user_upload".equals(item.getSourceType()))
                    .sorted(Comparator.comparingInt(this::inputOrder)).toList();
            long sequence = 0;
            List<RuntimeEvent> combined = new ArrayList<>();
            for (ArtifactLedgerEntity input : inputs) {
                ConversationFileRecord file = conversationFileRepository.findFile(input.getSourceId()).orElse(null);
                String status = file != null && file.ready() ? "AVAILABLE" : "UNAVAILABLE";
                combined.add(new RuntimeEvent(RuntimeEvent.SCHEMA_VERSION_V1,
                        "history:" + run.getRunId() + ":input:" + input.getArtifactId(), ++sequence,
                        RuntimeEventType.INPUT_FILE, input.getCreatedAt(), run.getSessionId(), run.getRunId(),
                        run.getRequestId(), run.getAgentId(), new InputFilePayload(input.getSourceId(),
                        input.getFileName(), input.getMimeType(), input.getFileSize() == null ? 0 : input.getFileSize(),
                        inputOrder(input), status)));
            }
            for (RuntimeEvent event : events) combined.add(new RuntimeEvent(event.getSchemaVersion(), event.getEventId(),
                    ++sequence, event.getEventType(), event.getOccurredAt(), event.getSessionId(), event.getRunId(),
                    event.getRequestId(), event.getAgentId(), event.getPayload()));
            events = combined;
        }
        events = withSupersededEvent(run, events);
        ContextUsageDTO contextUsage = RuntimeRunUsageAssembler.contextUsage(invocations);
        RunTokenSummaryDTO tokenSummary = RuntimeRunUsageAssembler.tokenSummary(invocations);
        return new RuntimeRunReplayDTO(run.getRunId(), run.getSessionId(), run.getRequestId(), run.getAgentId(),
                task, normalizeRunStatus(run.getStatus()), run.getStartedAt(), run.getFinishedAt(),
                RuntimeEventToolPresentation.summary(run.getSummary()), run.getErrorCode(),
                RuntimeEventToolPresentation.errorMessage(run.getErrorMessage()), true, dataIncomplete,
                events.stream().map(this::toEvent).toList(), contextUsage, tokenSummary);
    }

    /**
     * 被替代/回退的 Run 在回放末尾补一条 durable non-terminal 事实。
     * 旧 Run 的终态事件仍保留，RUN_SUPERSEDED 只表达“默认视图隐藏”，不改变账本。
     */
    private List<RuntimeEvent> withSupersededEvent(RunLedgerEntity run, List<RuntimeEvent> events) {
        if (run == null || run.getSupersededAt() == null) {
            return events;
        }
        long sequence = events.stream().mapToLong(RuntimeEvent::getSequence).max().orElse(0L) + 1L;
        String mode = StringUtils.hasText(run.getSupersedeMode())
                ? run.getSupersedeMode()
                : (StringUtils.hasText(run.getSupersededByRunId()) ? "EDIT" : "REVERT");
        List<RuntimeEvent> combined = new ArrayList<>(events);
        combined.add(new RuntimeEvent(RuntimeEvent.SCHEMA_VERSION_V1,
                "history:" + run.getRunId() + ":superseded", sequence, RuntimeEventType.RUN_SUPERSEDED,
                run.getSupersededAt(), run.getSessionId(), run.getRunId(), run.getRequestId(), run.getAgentId(),
                new RunSupersededPayload(run.getRunId(), run.getSupersededByRunId(), mode,
                        run.getSupersededAt(), null)));
        return combined;
    }

    private int inputOrder(ArtifactLedgerEntity artifact) {
        try {
            return com.alibaba.fastjson.JSON.parseObject(artifact.getMetadataJson()).getIntValue("inputOrder");
        } catch (RuntimeException ignored) {
            return Integer.MAX_VALUE;
        }
    }

    private RuntimeHistoryEventDTO toEvent(RuntimeEvent event) {
        return new RuntimeHistoryEventDTO(event.getSchemaVersion(), event.getEventId(), event.getSequence(), event.getEventType().name(),
                event.getOccurredAt(), event.getSessionId(), event.getRunId(), event.getRequestId(), event.getAgentId(), event.getPayload());
    }

    /** 摘要端点复用同一状态归一，避免新旧读取对同一 Run 给出不同状态字符串。 */
    static String normalizeRunStatus(String status) {
        if ("FAILED".equalsIgnoreCase(status)) return "FAILED";
        if ("CANCELLED".equalsIgnoreCase(status)) return "CANCELLED";
        if ("WAITING_USER_INPUT".equalsIgnoreCase(status)) return "WAITING_USER_INPUT";
        if ("COMPLETED".equalsIgnoreCase(status) || "SUCCESS".equalsIgnoreCase(status)) return "COMPLETED";
        return "RUNNING";
    }

    private static String text(Map<String, Object> values, String key) {
        Object value = values == null ? null : values.get(key);
        return value == null ? "" : String.valueOf(value);
    }

    /** query_text is authoritative; ext.queryText exists only for pre-upgrade rows. */
    static String queryText(RunLedgerEntity run) {
        if (run == null) return "";
        if (StringUtils.hasText(run.getQueryText())) return run.getQueryText();
        return text(run.getExt(), "queryText");
    }
}
