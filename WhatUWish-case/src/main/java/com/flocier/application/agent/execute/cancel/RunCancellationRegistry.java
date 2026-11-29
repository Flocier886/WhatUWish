package com.flocier.application.agent.execute.cancel;

import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/** 进程内活跃 Run 的取消句柄登记表；worker 结束时注销。 */
@Component
public class RunCancellationRegistry {

    private final ConcurrentMap<String, RunCancellationHandle> handles = new ConcurrentHashMap<>();

    public RunCancellationHandle register(String runId) {
        if (!StringUtils.hasText(runId)) {
            throw new IllegalArgumentException("runId must not be blank");
        }
        return handles.computeIfAbsent(runId, RunCancellationHandle::new);
    }

    public Optional<RunCancellationHandle> find(String runId) {
        return StringUtils.hasText(runId) ? Optional.ofNullable(handles.get(runId)) : Optional.empty();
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

    public void acknowledgeTerminal(String runId, String status) {
        RunCancellationHandle handle = handles.get(runId);
        if (handle != null) {
            handle.acknowledgeTerminal(status);
        }
    }

    public void remove(String runId) {
        if (StringUtils.hasText(runId)) {
            handles.remove(runId);
        }
    }
}
