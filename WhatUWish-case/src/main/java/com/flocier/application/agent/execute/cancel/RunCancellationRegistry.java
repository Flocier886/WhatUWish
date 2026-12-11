package com.flocier.application.agent.execute.cancel;

import com.flocier.types.exception.ConcurrentRunException;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/**
 * 进程内活跃 Run 的取消句柄登记表；worker 结束时注销。
 *
 * <p>同时维护 sessionId → runId 的活跃索引：同一会话只允许一个仍在运行的 Run，
 * 第二个请求在派发前以 409 拒绝。终态与派发失败都会释放该索引。</p>
 */
@Component
public class RunCancellationRegistry {

    static final String CONCURRENT_RUN_CODE = "RUN_IN_PROGRESS";
    static final String CONCURRENT_RUN_MESSAGE = "当前会话已有运行中的任务，请等待完成或先停止";

    private final ConcurrentMap<String, RunCancellationHandle> handles = new ConcurrentHashMap<>();
    private final ConcurrentMap<String, String> activeRunBySession = new ConcurrentHashMap<>();

    public RunCancellationHandle register(String runId) {
        return register(runId, null);
    }

    /**
     * 登记活跃 Run。若同一 session 已有另一个仍存活的 runId，抛出 409 冲突。
     * 同一 runId 重复登记保持幂等；未提供 sessionId 的旧入口不参与会话互斥。
     */
    public synchronized RunCancellationHandle register(String runId, String sessionId) {
        if (!StringUtils.hasText(runId)) {
            throw new IllegalArgumentException("runId must not be blank");
        }
        String rid = runId.trim();
        String sid = StringUtils.hasText(sessionId) ? sessionId.trim() : null;
        if (sid != null) {
            String activeRunId = activeRunBySession.get(sid);
            if (activeRunId != null && !activeRunId.equals(rid) && handles.containsKey(activeRunId)) {
                throw new ConcurrentRunException(CONCURRENT_RUN_CODE, CONCURRENT_RUN_MESSAGE, activeRunId, sid);
            }
            activeRunBySession.put(sid, rid);
        }
        return handles.computeIfAbsent(rid, RunCancellationHandle::new);
    }

    public Optional<RunCancellationHandle> find(String runId) {
        return StringUtils.hasText(runId) ? Optional.ofNullable(handles.get(runId)) : Optional.empty();
    }

    /**
     * 只读查询会话当前正在运行的 Run；不会创建、修改或延长任何句柄。
     *
     * <p>会话级跟随流用它把 sessionId 解析成活跃 runId。句柄已被注销但索引残留时
     * 顺手清理并返回空，避免跟随到一个已经结束的 Run。</p>
     */
    public Optional<String> findActiveRunIdBySession(String sessionId) {
        if (!StringUtils.hasText(sessionId)) return Optional.empty();
        String sid = sessionId.trim();
        String runId = activeRunBySession.get(sid);
        if (runId == null) return Optional.empty();
        if (!handles.containsKey(runId)) {
            activeRunBySession.remove(sid, runId);
            return Optional.empty();
        }
        return Optional.of(runId);
    }

    /** 只有存在活跃令牌且首次受理时返回 true。 */
    public boolean requestCancel(String runId) {
        RunCancellationHandle handle = handles.get(runId);
        return handle != null && handle.requestCancel();
    }

    public boolean isCancelling(String runId) {
        RunCancellationHandle handle = handles.get(runId);
        return handle != null && handle.isCancelled();
    }

    public synchronized void acknowledgeTerminal(String runId, String status) {
        RunCancellationHandle handle = handles.get(runId);
        if (handle != null) {
            handle.acknowledgeTerminal(status);
        }
        releaseSession(runId);
    }

    /** worker 结束或派发失败时注销句柄，并释放该 Run 占用的会话门。 */
    public synchronized void remove(String runId) {
        if (StringUtils.hasText(runId)) {
            handles.remove(runId);
            releaseSession(runId);
        }
    }

    private void releaseSession(String runId) {
        if (StringUtils.hasText(runId)) {
            activeRunBySession.values().removeIf(runId::equals);
        }
    }
}
