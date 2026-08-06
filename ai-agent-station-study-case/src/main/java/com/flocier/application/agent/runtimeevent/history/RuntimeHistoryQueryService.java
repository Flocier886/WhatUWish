package com.flocier.application.agent.runtimeevent.history;

import com.flocier.application.agent.runtimeevent.history.dto.RuntimeHistoryEventDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionHistoryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionSummaryDTO;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeReplayProjection;
import com.flocier.domain.agent.runtime.event.RuntimeReplayAssembler;
import com.flocier.domain.agent.runtime.event.RuntimeEventToolPresentation;
import com.flocier.domain.agent.runtime.agent.tool.rich.deepsearch.DeepSearchRuntimeReplayProjector;
import com.flocier.domain.ledger.model.entity.LedgerRunQueryEntity;
import com.flocier.domain.ledger.model.entity.LedgerSessionQueryEntity;
import com.flocier.domain.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.ledger.service.ExecutionReplayService;
import com.flocier.domain.ledger.service.LedgerQueryService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;

/** 本地单用户历史读取入口；未来身份范围校验应收口在该服务。 */
@Service
@RequiredArgsConstructor
public class RuntimeHistoryQueryService {

    private static final int DEFAULT_LIMIT = 50;
    private static final int MAX_LIMIT = 100;

    private final LedgerQueryService ledgerQueryService;
    private final ExecutionReplayService executionReplayService;
    private final RuntimeReplayEventMapper replayEventMapper;
    private final DeepSearchRuntimeReplayProjector deepSearchRuntimeReplayProjector;
    private final RuntimeReplayAssembler runtimeReplayAssembler;

    public List<RuntimeSessionSummaryDTO> listSessions(Integer limit) {
        return ledgerQueryService.queryRecentSessions(LedgerSessionQueryEntity.builder().limit(normalizeLimit(limit)).build())
                .stream().map(this::toSession).toList();
    }

    public Optional<RuntimeSessionHistoryDTO> findSession(String sessionId, Integer limit) {
        if (!StringUtils.hasText(sessionId)) return Optional.empty();
        Optional<SessionLedgerEntity> session = ledgerQueryService.querySession(sessionId);
        if (session.isEmpty()) return Optional.empty();
        List<RunLedgerEntity> runs = ledgerQueryService.queryRuns(LedgerRunQueryEntity.builder()
                .sessionId(sessionId).limit(normalizeLimit(limit)).build());
        Map<String, RunReplayTimeline> replayByRunId = executionReplayService.replaySession(sessionId, normalizeLimit(limit)).stream()
                .collect(Collectors.toMap(RunReplayTimeline::getRunId, Function.identity(), (left, right) -> left));
        List<RuntimeRunReplayDTO> replays = runs.stream()
                .map(run -> toRun(run, replayByRunId.get(run.getRunId())))
                .toList();
        return Optional.of(new RuntimeSessionHistoryDTO(toSession(session.get()), replays, true));
    }

    public Optional<RuntimeRunReplayDTO> findRun(String runId) {
        if (!StringUtils.hasText(runId)) return Optional.empty();
        return ledgerQueryService.queryRunView(runId)
                .map(view -> toRun(view.getRun(), executionReplayService.replayRun(runId)));
    }

    private RuntimeRunReplayDTO toRun(RunLedgerEntity run, RunReplayTimeline replay) {
        RuntimeReplayProjection projection = runtimeReplayAssembler.assemble(
                run,
                replayEventMapper.project(run, replay),
                deepSearchRuntimeReplayProjector.project(run)
        );
        String task = queryText(run);
        boolean dataIncomplete = projection.isDataIncomplete() || !StringUtils.hasText(task);
        return new RuntimeRunReplayDTO(run.getRunId(), run.getSessionId(), run.getRequestId(), run.getAgentId(),
                task, normalizeRunStatus(run.getStatus()), run.getStartedAt(), run.getFinishedAt(),
                RuntimeEventToolPresentation.summary(run.getSummary()), run.getErrorCode(),
                RuntimeEventToolPresentation.errorMessage(run.getErrorMessage()), true, dataIncomplete,
                projection.getEvents().stream().map(this::toEvent).toList());
    }

    private RuntimeHistoryEventDTO toEvent(RuntimeEvent event) {
        return new RuntimeHistoryEventDTO(event.getSchemaVersion(), event.getEventId(), event.getSequence(), event.getEventType().name(),
                event.getOccurredAt(), event.getSessionId(), event.getRunId(), event.getRequestId(), event.getAgentId(), event.getPayload());
    }

    private RuntimeSessionSummaryDTO toSession(SessionLedgerEntity session) {
        String title = StringUtils.hasText(session.getTitle()) ? session.getTitle()
                : StringUtils.hasText(session.getLatestQueryText()) ? abbreviate(session.getLatestQueryText()) : "新建对话";
        return new RuntimeSessionSummaryDTO(session.getSessionId(), title, session.getAgentId(), session.getStatus(),
                session.getLatestQueryText(), session.getLatestSummaryText(), intValue(session.getRunCount()),
                intValue(session.getFinishedRunCount()), intValue(session.getFailedRunCount()), session.getStartedAt(),
                session.getLastActiveAt(), true);
    }

    private int normalizeLimit(Integer limit) {
        if (limit == null || limit <= 0) return DEFAULT_LIMIT;
        return Math.min(limit, MAX_LIMIT);
    }

    private int intValue(Integer value) { return value == null ? 0 : value; }

    private String normalizeRunStatus(String status) {
        if ("FAILED".equalsIgnoreCase(status)) return "FAILED";
        if ("COMPLETED".equalsIgnoreCase(status) || "SUCCESS".equalsIgnoreCase(status)) return "COMPLETED";
        return "RUNNING";
    }

    private String text(Map<String, Object> values, String key) {
        Object value = values == null ? null : values.get(key);
        return value == null ? "" : String.valueOf(value);
    }

    /** query_text is authoritative; ext.queryText exists only for pre-upgrade rows. */
    private String queryText(RunLedgerEntity run) {
        if (run == null) return "";
        if (StringUtils.hasText(run.getQueryText())) return run.getQueryText();
        return text(run.getExt(), "queryText");
    }

    private String abbreviate(String value) {
        return value.length() <= 22 ? value : value.substring(0, 22);
    }
}
