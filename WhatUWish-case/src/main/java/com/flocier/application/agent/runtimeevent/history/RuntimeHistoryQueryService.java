package com.flocier.application.agent.runtimeevent.history;

import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionHistoryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionSummaryDTO;
import com.flocier.domain.ledger.model.entity.LedgerRunQueryEntity;
import com.flocier.domain.ledger.model.entity.LedgerRunView;
import com.flocier.domain.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.ledger.model.entity.SessionLedgerEntity;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.domain.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.ledger.service.ExecutionReplayService;
import com.flocier.domain.ledger.service.LedgerQueryService;
import com.flocier.types.auth.OwnershipPolicy;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.List;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * 历史读取入口，也是会话 / Run 归属校验的统一边界。
 *
 * <p>普通用户只能看到自己拥有的会话与 Run；升级前未记录归属的数据只对管理员可见，
 * 管理员也不能读取他人数据。跨用户查询按「不存在」处理，隐藏资源存在性。</p>
 */
@Service
@RequiredArgsConstructor
public class RuntimeHistoryQueryService {

    private static final int DEFAULT_LIMIT = 50;
    private static final int MAX_LIMIT = 100;

    private final LedgerQueryService ledgerQueryService;
    private final ExecutionReplayService executionReplayService;
    private final RuntimeHistoryReplayAssembler replayAssembler;

    /** 按当前用户列出会话；管理员额外合并升级前的空归属历史。 */
    public List<RuntimeSessionSummaryDTO> listSessions(Integer limit) {
        AuthenticatedUser viewer = UserRequestContext.require();
        int normalized = normalizeLimit(limit);
        List<SessionLedgerEntity> sessions =
                new ArrayList<>(ledgerQueryService.queryRecentSessionsByUser(viewer.getUserId(), normalized));
        if (viewer.isAdmin()) {
            sessions.addAll(ledgerQueryService.queryLegacySessions(normalized));
        }
        return sessions.stream()
                .sorted(Comparator.comparing(SessionLedgerEntity::getLastActiveAt,
                        Comparator.nullsLast(Comparator.reverseOrder())))
                .limit(normalized)
                .map(this::toSession).toList();
    }

    public Optional<RuntimeSessionHistoryDTO> findSession(String sessionId, Integer limit) {
        return findSession(sessionId, limit, false);
    }

    public Optional<RuntimeSessionHistoryDTO> findSession(String sessionId, Integer limit, boolean includeInputs) {
        if (!StringUtils.hasText(sessionId)) return Optional.empty();
        AuthenticatedUser viewer = UserRequestContext.require();
        Optional<SessionLedgerEntity> session = ledgerQueryService.querySession(sessionId);
        if (session.isEmpty() || !visibleTo(viewer, session.get().getUserId())) return Optional.empty();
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
        AuthenticatedUser viewer = UserRequestContext.require();
        return ledgerQueryService.queryRunView(runId)
                .filter(view -> visibleTo(viewer, ownerOf(view)))
                .map(view -> replayAssembler.toRun(view.getRun(), executionReplayService.replayRun(runId), includeInputs));
    }

    /** Run 自身没有归属时回退到会话；两者都空表示升级前的历史数据。 */
    private String ownerOf(LedgerRunView view) {
        if (view == null || view.getRun() == null) return null;
        if (StringUtils.hasText(view.getRun().getUserId())) return view.getRun().getUserId();
        return view.getSession() == null ? null : view.getSession().getUserId();
    }

    /** 归属规则与其余边界共用：空归属为升级前历史数据，只对管理员可见。 */
    private boolean visibleTo(AuthenticatedUser viewer, String ownerUserId) {
        return OwnershipPolicy.canAccess(viewer.getUserId(), viewer.getRole(), ownerUserId);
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
