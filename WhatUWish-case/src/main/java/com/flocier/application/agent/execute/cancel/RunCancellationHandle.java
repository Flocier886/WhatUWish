package com.flocier.application.agent.execute.cancel;

import com.flocier.domain.agent.runtime.agent.RunCancellationToken;

import java.util.ArrayList;
import java.util.List;

/**
 * 一个 Run 的协作式取消句柄。
 *
 * <p>状态机：RUNNING --requestCancel--> CANCELLING --acknowledgeTerminal--> CANCELLED/FINISHED。
 * 只有第一个终态生效；取消不覆盖 worker 已自然完成的终态。</p>
 */
public final class RunCancellationHandle implements RunCancellationToken {

    public enum State {
        RUNNING,
        CANCELLING,
        FINISHED
    }

    private final String runId;
    private final List<Runnable> cancelListeners = new ArrayList<>();
    private State state = State.RUNNING;
    private String terminalStatus;

    public RunCancellationHandle(String runId) {
        this.runId = runId;
    }

    public String getRunId() {
        return runId;
    }

    /** 仅首次受理返回 true；已取消或已结束都返回 false。 */
    public boolean requestCancel() {
        List<Runnable> listeners;
        synchronized (this) {
            if (state != State.RUNNING) {
                return false;
            }
            state = State.CANCELLING;
            listeners = new ArrayList<>(cancelListeners);
            cancelListeners.clear();
        }
        for (Runnable listener : listeners) {
            try {
                listener.run();
            } catch (RuntimeException ignored) {
                // 取消回调只做尽力清理，不能覆盖取消状态本身。
            }
        }
        return true;
    }

    /** 取消后注册的回调立即执行，保证排队任务不会漏清理。 */
    @Override
    public void onCancel(Runnable listener) {
        if (listener == null) {
            return;
        }
        synchronized (this) {
            if (!isCancelled()) {
                cancelListeners.add(listener);
                return;
            }
        }
        listener.run();
    }

    /** 调用结束后注销监听器；已取消时监听器列表已被清空，本方法为安全空操作。 */
    @Override
    public synchronized void removeCancelListener(Runnable listener) {
        if (listener != null) {
            cancelListeners.remove(listener);
        }
    }

    /** CANCELLING 或已确认为 CANCELLED 的运行对执行器可见为“已取消”。 */
    @Override
    public synchronized boolean isCancelled() {
        return state == State.CANCELLING
                || (state == State.FINISHED && "CANCELLED".equalsIgnoreCase(terminalStatus));
    }

    /** 只有第一个终态生效；返回 false 表示终态已由更早的路径确定。 */
    public synchronized boolean acknowledgeTerminal(String status) {
        if (state == State.FINISHED) {
            return false;
        }
        state = State.FINISHED;
        terminalStatus = status;
        return true;
    }

    public synchronized State getState() {
        return state;
    }

    public synchronized String getTerminalStatus() {
        return terminalStatus;
    }
}
