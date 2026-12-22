package com.flocier.application.agent.runtimeevent.history;

import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionBriefDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionHistoryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionPageDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionRunsDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionSummaryDTO;
import com.flocier.domain.agent.ledger.model.entity.LedgerRunQueryEntity;
import com.flocier.domain.agent.ledger.model.entity.LedgerRunView;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.agent.ledger.service.ExecutionReplayService;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.types.auth.OwnershipPolicy;
import com.flocier.types.exception.BadRequestException;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.time.Instant;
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
    private static final int MAX_QUERY_LENGTH = 100;

    /** 与 SQL 一致：最近活跃时间倒序 + 会话标识倒序。 */
    private static final Comparator<SessionLedgerEntity> SESSION_ORDER =
            Comparator.comparing(SessionLedgerEntity::getLastActiveAt,
                            Comparator.nullsLast(Comparator.reverseOrder()))
                    .thenComparing(SessionLedgerEntity::getSessionId,
                            Comparator.nullsLast(Comparator.reverseOrder()));

    /** 生命周期开启后：pinned DESC, last_active_at DESC, session_id DESC。 */
    private static final Comparator<SessionLedgerEntity> SESSION_ORDER_LIFECYCLE =
            Comparator.comparing((SessionLedgerEntity item) -> Boolean.TRUE.equals(item.getPinned())).reversed()
                    .thenComparing(SessionLedgerEntity::getLastActiveAt,
                            Comparator.nullsLast(Comparator.reverseOrder()))
                    .thenComparing(SessionLedgerEntity::getSessionId,
                            Comparator.nullsLast(Comparator.reverseOrder()));

    private final LedgerQueryService ledgerQueryService;
    private final ExecutionReplayService executionReplayService;
    private final RuntimeHistoryReplayAssembler replayAssembler;

    /** DDL 未执行前默认关闭；关闭时列表走旧查询，PATCH/DELETE 由 controller 返回 503。 */
    @Value("${session.lifecycle.enabled:false}")
    private boolean sessionLifecycleEnabled;

    /** 按当前用户列出第一页会话；管理员额外合并升级前的空归属历史。 */
    public List<RuntimeSessionSummaryDTO> listSessions(Integer limit) {
        return listSessions(limit, null).getSessions();
    }

    /**
     * 按当前用户分页列出会话。
     * 管理员把本人会话与空归属历史放在同一游标顺序里合并，避免跨页重复或遗漏。
     */
    public RuntimeSessionPageDTO listSessions(Integer limit, String after) {
        return listSessions(limit, after, null, false);
    }

    /**
     * 生命周期开启后支持搜索、归档过滤与置顶游标；关闭时完全忽略 q/archived，
     * 仍走旧查询与 v1 游标，避免 DDL 未执行时出现半开行为。
     */
    public RuntimeSessionPageDTO listSessions(Integer limit, String after, String q, boolean archived) {
        AuthenticatedUser viewer = UserRequestContext.require();
        int normalized = normalizeLimit(limit);
        RuntimeHistoryCursor.Cursor cursor = cursor(after);
        int fetch = normalized + 1;
        boolean lifecycle = sessionLifecycleEnabled;
        String search = lifecycle ? normalizeQuery(q) : null;
        boolean archivedFilter = lifecycle && archived;
        List<SessionLedgerEntity> sessions = new ArrayList<>(lifecycle
                ? ledgerQueryService.querySessionsByUser(viewer.getUserId(), search, archivedFilter, fetch,
                        cursorAt(cursor), cursorPinned(cursor), cursorId(cursor))
                : ledgerQueryService.queryRecentSessionsByUser(viewer.getUserId(), fetch, cursorAt(cursor),
                        cursorId(cursor)));
        if (viewer.isAdmin()) {
            sessions.addAll(lifecycle
                    ? ledgerQueryService.queryLegacySessions(search, archivedFilter, fetch, cursorAt(cursor),
                            cursorPinned(cursor), cursorId(cursor))
                    : ledgerQueryService.queryLegacySessions(fetch, cursorAt(cursor), cursorId(cursor)));
        }
        sessions.sort(lifecycle ? SESSION_ORDER_LIFECYCLE : SESSION_ORDER);
        boolean hasMore = sessions.size() > normalized;
        List<SessionLedgerEntity> page = sessions.stream().limit(normalized).toList();
        String nextCursor = hasMore ? nextCursor(page, lifecycle) : null;
        Map<String, Integer> artifactCounts = artifactCounts(page);
        return new RuntimeSessionPageDTO(page.stream()
                .map(item -> RuntimeSessionSummaryMapper.toSummary(item,
                        artifactCounts.getOrDefault(item.getSessionId(), 0)))
                .toList(),
                nextCursor, hasMore && nextCursor != null,
                new RuntimeSessionPageDTO.Capabilities(lifecycle));
    }

    public Optional<RuntimeSessionHistoryDTO> findSession(String sessionId, Integer limit) {
        return findSession(sessionId, limit, false);
    }

    public Optional<RuntimeSessionHistoryDTO> findSession(String sessionId, Integer limit, boolean includeInputs) {
        return findSession(sessionId, limit, null, includeInputs);
    }

    public Optional<RuntimeSessionHistoryDTO> findSession(String sessionId, Integer limit, String after,
                                                          boolean includeInputs) {
        return findSession(sessionId, limit, after, includeInputs, false);
    }

    /**
     * 会话历史。默认只返回未被替代的 Run；{@code includeSuperseded=true} 是显式历史/审计视图，
     * 返回完整账本（含被替代 Run），但仍不物理删除任何事实。
     */
    public Optional<RuntimeSessionHistoryDTO> findSession(String sessionId, Integer limit, String after,
                                                          boolean includeInputs, boolean includeSuperseded) {
        if (!StringUtils.hasText(sessionId)) return Optional.empty();
        AuthenticatedUser viewer = UserRequestContext.require();
        Optional<SessionLedgerEntity> session = sessionLifecycleEnabled
                ? ledgerQueryService.querySessionLifecycle(sessionId)
                : ledgerQueryService.querySession(sessionId);
        if (session.isEmpty() || !visibleTo(viewer, session.get().getUserId())) return Optional.empty();
        if (sessionLifecycleEnabled && session.get().getDeletedAt() != null) return Optional.empty();
        int normalized = normalizeLimit(limit);
        RuntimeHistoryCursor.Cursor cursor = cursor(after);
        List<RunLedgerEntity> fetched = ledgerQueryService.queryRuns(LedgerRunQueryEntity.builder()
                .sessionId(sessionId).limit(normalized + 1)
                .afterStartedAt(cursorAt(cursor)).afterRunId(cursorId(cursor))
                .includeSuperseded(includeSuperseded)
                .build());
        boolean hasMore = fetched.size() > normalized;
        List<RunLedgerEntity> runs = fetched.stream().limit(normalized).toList();
        Map<String, RunReplayTimeline> replayByRunId = executionReplayService.replayRuns(runs).stream()
                .collect(Collectors.toMap(RunReplayTimeline::getRunId, Function.identity(), (left, right) -> left));
        List<String> runIds = runs.stream().map(RunLedgerEntity::getRunId).toList();
        List<LlmInvocationLedgerEntity> invocations =
                ledgerQueryService.queryLlmInvocationsByRunIds(runIds);
        Map<String, List<LlmInvocationLedgerEntity>> invocationsByRun =
                invocations == null ? Map.of() : invocations.stream()
                        .collect(Collectors.groupingBy(LlmInvocationLedgerEntity::getRunId));
        List<RuntimeRunReplayDTO> replays = runs.stream()
                .map(run -> replayAssembler.toRun(run, replayByRunId.get(run.getRunId()), includeInputs,
                        invocationsByRun.getOrDefault(run.getRunId(), List.of())))
                .toList();
        String nextCursor = hasMore ? nextRunCursor(runs) : null;
        return Optional.of(new RuntimeSessionHistoryDTO(RuntimeSessionSummaryMapper.toSummary(session.get(),
                artifactCount(sessionId)), replays, true, nextCursor,
                hasMore && nextCursor != null));
    }

    /**
     * 会话 Run 摘要分页：与 {@link #findSession} 共用归属、游标、排序与替代过滤规则，
     * 但只读 Run 主账本，不装配事件时间线、不查 invocation 明细（避免 N+1）。
     *
     * <p>空会话返回空列表；不存在或跨用户返回 empty，由 controller 统一 404。</p>
     */
    public Optional<RuntimeSessionRunsDTO> findSessionRunSummaries(String sessionId, Integer limit, String after,
                                                                   boolean includeSuperseded) {
        if (!StringUtils.hasText(sessionId)) return Optional.empty();
        AuthenticatedUser viewer = UserRequestContext.require();
        Optional<SessionLedgerEntity> session = sessionLifecycleEnabled
                ? ledgerQueryService.querySessionLifecycle(sessionId)
                : ledgerQueryService.querySession(sessionId);
        if (session.isEmpty() || !visibleTo(viewer, session.get().getUserId())) return Optional.empty();
        if (sessionLifecycleEnabled && session.get().getDeletedAt() != null) return Optional.empty();
        int normalized = normalizeLimit(limit);
        RuntimeHistoryCursor.Cursor cursor = cursor(after);
        List<RunLedgerEntity> fetched = ledgerQueryService.queryRuns(LedgerRunQueryEntity.builder()
                .sessionId(sessionId).limit(normalized + 1)
                .afterStartedAt(cursorAt(cursor)).afterRunId(cursorId(cursor))
                .includeSuperseded(includeSuperseded)
                .build());
        boolean hasMore = fetched.size() > normalized;
        List<RunLedgerEntity> runs = fetched.stream().limit(normalized).toList();
        String nextCursor = hasMore ? nextRunCursor(runs) : null;
        RuntimeSessionSummaryDTO summary = RuntimeSessionSummaryMapper.toSummary(session.get(),
                artifactCount(sessionId));
        return Optional.of(new RuntimeSessionRunsDTO(
                new RuntimeSessionBriefDTO(summary.getSessionId(), summary.getTitle(), session.get().getLastActiveAt()),
                runs.stream().map(RuntimeRunSummaryMapper::toSummary).toList(),
                nextCursor, hasMore && nextCursor != null));
    }

    public Optional<RuntimeRunReplayDTO> findRun(String runId) {
        return findRun(runId, false);
    }

    public Optional<RuntimeRunReplayDTO> findRun(String runId, boolean includeInputs) {
        if (!StringUtils.hasText(runId)) return Optional.empty();
        AuthenticatedUser viewer = UserRequestContext.require();
        return ledgerQueryService.queryRunView(runId)
                .filter(view -> visibleTo(viewer, ownerOf(view)))
                .filter(view -> !sessionLifecycleEnabled || !sessionDeleted(view))
                .map(view -> replayAssembler.toRun(view.getRun(), executionReplayService.replayRun(runId),
                        includeInputs,
                        view.getLlmInvocations() == null ? List.of() : view.getLlmInvocations()));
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

    private RuntimeHistoryCursor.Cursor cursor(String after) {
        return StringUtils.hasText(after) ? RuntimeHistoryCursor.require(after) : null;
    }

    private Instant cursorAt(RuntimeHistoryCursor.Cursor cursor) {
        return cursor == null ? null : cursor.at();
    }

    private String cursorId(RuntimeHistoryCursor.Cursor cursor) {
        return cursor == null ? null : cursor.id();
    }

    private String nextCursor(List<SessionLedgerEntity> page, boolean lifecycle) {
        if (page.isEmpty()) return null;
        SessionLedgerEntity last = page.get(page.size() - 1);
        return lifecycle
                ? RuntimeHistoryCursor.encodeSession(Boolean.TRUE.equals(last.getPinned()),
                        last.getLastActiveAt(), last.getSessionId())
                : RuntimeHistoryCursor.encode(last.getLastActiveAt(), last.getSessionId());
    }

    private String nextRunCursor(List<RunLedgerEntity> runs) {
        if (runs.isEmpty()) return null;
        RunLedgerEntity last = runs.get(runs.size() - 1);
        return RuntimeHistoryCursor.encode(last.getStartedAt(), last.getRunId());
    }

    private int normalizeLimit(Integer limit) {
        if (limit == null || limit <= 0) return DEFAULT_LIMIT;
        return Math.min(limit, MAX_LIMIT);
    }

    private Boolean cursorPinned(RuntimeHistoryCursor.Cursor cursor) {
        return cursor == null ? null : cursor.pinned();
    }

    /** 搜索词只做长度校验；空串视为不过滤。 */
    private String normalizeQuery(String q) {
        if (!StringUtils.hasText(q)) return null;
        String trimmed = q.trim();
        if (trimmed.length() > MAX_QUERY_LENGTH) {
            throw new BadRequestException("400", "搜索关键词不能超过 100 个字符");
        }
        return trimmed;
    }

    /** 已删除会话下的 Run 一律按不存在处理。 */
    private boolean sessionDeleted(LedgerRunView view) {
        String sessionId = view == null || view.getRun() == null ? null : view.getRun().getSessionId();
        if (!StringUtils.hasText(sessionId)) return false;
        return ledgerQueryService.querySessionLifecycle(sessionId)
                .map(session -> session.getDeletedAt() != null)
                .orElse(false);
    }

    /** 一页会话一次批量产物计数查询，避免逐会话补查 N+1。 */
    private Map<String, Integer> artifactCounts(List<SessionLedgerEntity> page) {
        List<String> sessionIds = page.stream()
                .map(SessionLedgerEntity::getSessionId)
                .filter(StringUtils::hasText)
                .distinct()
                .toList();
        if (sessionIds.isEmpty()) {
            return Map.of();
        }
        Map<String, Integer> counts = ledgerQueryService.querySessionArtifactCounts(sessionIds);
        return counts == null ? Map.of() : counts;
    }

    private int artifactCount(String sessionId) {
        if (!StringUtils.hasText(sessionId)) {
            return 0;
        }
        Map<String, Integer> counts = ledgerQueryService.querySessionArtifactCounts(List.of(sessionId));
        if (counts == null) {
            return 0;
        }
        Integer count = counts.get(sessionId);
        return count == null ? 0 : Math.max(count, 0);
    }
}
