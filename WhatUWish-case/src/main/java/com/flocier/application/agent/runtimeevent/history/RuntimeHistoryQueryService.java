package com.flocier.application.agent.runtimeevent.history;

import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionHistoryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionSummaryDTO;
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
    private final RuntimeHistoryReplayAssembler replayAssembler;

    /** 当前本地单用户运行时按账本列出所有会话。 */
    public List<RuntimeSessionSummaryDTO> listSessions(Integer limit) {
        return ledgerQueryService.queryRecentSessions(LedgerSessionQueryEntity.builder().limit(normalizeLimit(limit)).build())
                .stream()
                .map(this::toSession).toList();
    }

    public Optional<RuntimeSessionHistoryDTO> findSession(String sessionId, Integer limit) {
        return findSession(sessionId, limit, false);
    }

    public Optional<RuntimeSessionHistoryDTO> findSession(String sessionId, Integer limit, boolean includeInputs) {
        if (!StringUtils.hasText(sessionId)) return Optional.empty();
        Optional<SessionLedgerEntity> session = ledgerQueryService.querySession(sessionId);
        if (session.isEmpty()) return Optional.empty();
        List<RunLedgerEntity> runs = ledgerQueryService.queryRuns(LedgerRunQueryEntity.builder()
                .sessionId(sessionId).limit(normalizeLimit(limit)).build());
        Map<String, RunReplayTimeline> replayByRunId = executionReplayService.replaySession(sessionId, normalizeLimit(limit)).stream()
                .collect(Collectors.toMap(RunReplayTimeline::getRunId, Function.identity(), (left, right) -> left));
        List<RuntimeRunReplayDTO> replays = runs.stream()
                .map(run -> replayAssembler.toRun(run, replayByRunId.get(run.getRunId()), includeInputs))
                .toList();
        return Optional.of(new RuntimeSessionHistoryDTO(toSession(session.get()), replays, true));
    }

    public Optional<RuntimeRunReplayDTO> findRun(String runId) {
        return findRun(runId, false);
    }

    public Optional<RuntimeRunReplayDTO> findRun(String runId, boolean includeInputs) {
        if (!StringUtils.hasText(runId)) return Optional.empty();
        return ledgerQueryService.queryRunView(runId)
                .map(view -> replayAssembler.toRun(view.getRun(), executionReplayService.replayRun(runId), includeInputs));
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

    private String abbreviate(String value) {
        return value.length() <= 22 ? value : value.substring(0, 22);
    }
}
