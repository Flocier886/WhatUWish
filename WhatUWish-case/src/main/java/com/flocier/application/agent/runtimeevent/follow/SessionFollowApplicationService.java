package com.flocier.application.agent.runtimeevent.follow;

import com.flocier.application.agent.authorization.ConversationSessionAuthorizationService;
import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryQueryService;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

/**
 * 会话级跟随流的 Run 解析：不创建 Run，也不改变 Run 创建/取消语义。
 *
 * <p>解析顺序（S1 无持久 monotonic event_seq）：</p>
 * <ol>
 *   <li>cursor 来自 {@code history:<runId>:...} 且该 Run 属于当前会话 → 跟随 cursor 对应的 Run，
 *       避免把新 Run 的实时事件续到旧 Run 的游标上（不混流）。</li>
 *   <li>会话有活跃 Run（{@link RunCancellationRegistry} 的 session→run 索引）→ 实时 attach。</li>
 *   <li>否则回放该会话最近一个 Run 的已落账事件（ledger 按 started_at DESC）。</li>
 * </ol>
 *
 * <p>归属校验统一委托 {@link ConversationSessionAuthorizationService#requireSessionAccess}：
 * 会话只读访问即可，跨用户 / 不存在 / 已删除统一 404。</p>
 */
@Service
@RequiredArgsConstructor
public class SessionFollowApplicationService {

    private static final String HISTORY_EVENT_PREFIX = "history:";
    private static final String NOT_FOUND_CODE = "RESOURCE_NOT_FOUND";
    private static final String NOT_FOUND_MESSAGE = "会话不存在或已被删除";
    private static final String RUNNING_STATUS = "RUNNING";

    private final RuntimeHistoryQueryService runtimeHistoryQueryService;
    private final RunCancellationRegistry runCancellationRegistry;
    private final ConversationSessionAuthorizationService sessionAuthorizationService;

    /**
     * 解析 sessionId 当前应跟随的 Run。
     *
     * @param sessionId  会话标识
     * @param lastEventId 已消费事件游标；可为空，来自 {@code Last-Event-ID} 头或 {@code lastEventId} 查询参数
     * @throws ResourceAccessDeniedException 会话不存在 / 跨用户 / 无任何可跟随 Run
     */
    public SessionFollowTarget resolve(String sessionId, String lastEventId) {
        AuthenticatedUser user = UserRequestContext.require();
        sessionAuthorizationService.requireSessionAccess(sessionId, user);

        // 1. 游标来自其它 Run：只跟随该 Run，避免把不同 Run 的事件混进同一条连接。
        Optional<RuntimeRunReplayDTO> cursorRun = cursorRun(sessionId, lastEventId);
        if (cursorRun.isPresent()) {
            return target(cursorRun.get());
        }

        // 2. 会话有活跃 Run：复用 run 级 attach 路径。
        Optional<String> activeRunId = runCancellationRegistry.findActiveRunIdBySession(sessionId);
        if (activeRunId.isPresent()) {
            Optional<RuntimeRunReplayDTO> activeRun = runtimeHistoryQueryService.findRun(activeRunId.get())
                    .filter(run -> sessionId.equals(run.getSessionId()));
            if (activeRun.isPresent()) {
                return target(activeRun.get());
            }
        }

        // 3. 无活跃 Run：最近一个 Run 的已落账事件；没有 Run 视同不可跟随。
        return runtimeHistoryQueryService.findSession(sessionId, 1, false)
                .flatMap(detail -> detail.getReplays() == null ? Optional.empty()
                        : detail.getReplays().stream().findFirst())
                .map(this::target)
                .orElseThrow(() -> new ResourceAccessDeniedException(NOT_FOUND_CODE, NOT_FOUND_MESSAGE));
    }

    /**
     * 只接受形如 {@code history:<runId>:<suffix>} 的回放事件 ID。
     *
     * <p>实时帧的临时 UUID 不带 Run 信息，无法判定归属；此时按未知游标处理，
     * 由回放 helper 从目标 Run 第一条事件补发，同样不会混流。</p>
     */
    private Optional<RuntimeRunReplayDTO> cursorRun(String sessionId, String lastEventId) {
        return runIdFromEventId(lastEventId)
                .flatMap(runtimeHistoryQueryService::findRun)
                .filter(run -> sessionId.equals(run.getSessionId()));
    }

    private SessionFollowTarget target(RuntimeRunReplayDTO run) {
        boolean live = RUNNING_STATUS.equalsIgnoreCase(run.getStatus())
                && runCancellationRegistry.find(run.getRunId()).isPresent();
        return new SessionFollowTarget(run, live);
    }

    static Optional<String> runIdFromEventId(String eventId) {
        if (!StringUtils.hasText(eventId) || !eventId.startsWith(HISTORY_EVENT_PREFIX)) {
            return Optional.empty();
        }
        int start = HISTORY_EVENT_PREFIX.length();
        int end = eventId.indexOf(':', start);
        String runId = end < 0 ? eventId.substring(start) : eventId.substring(start, end);
        return StringUtils.hasText(runId) ? Optional.of(runId) : Optional.empty();
    }
}
