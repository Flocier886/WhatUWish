package com.flocier.domain.agent.image.cancel;

import com.flocier.domain.agent.image.model.ImageWorkbenchStatuses;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationCancellationSignal;

import java.util.ArrayList;
import java.util.List;

/**
 * 一次工作台图片生成执行的协作式取消句柄。
 *
 * <p>状态机：RUNNING --requestCancel--> CANCELLING --acknowledgeTerminal--> FINISHED。
 * 只有第一次受理返回 true；取消请求不覆盖执行器已经确认的自然终态。</p>
 */
public final class ImageWorkbenchCancellationHandle implements ImageGenerationCancellationSignal {

    public enum State {
        RUNNING,
        CANCELLING,
        FINISHED
    }

    private final String executionId;
    private final List<Runnable> cancelListeners = new ArrayList<>();
    private State state = State.RUNNING;
    private String terminalStatus;

    public ImageWorkbenchCancellationHandle(String executionId) {
        this.executionId = executionId;
    }

    public String getExecutionId() {
        return executionId;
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
                // 取消回调只做尽力中断，不能覆盖取消状态本身。
            }
        }
        return true;
    }

    /** 取消已受理但尚未确认终态；重复取消保持该状态。 */
    public synchronized boolean isCancelling() {
        return state == State.CANCELLING;
    }

    @Override
    public synchronized boolean isCancelled() {
        return state == State.CANCELLING
                || (state == State.FINISHED && ImageWorkbenchStatuses.CANCELLED.equalsIgnoreCase(terminalStatus));
    }

    /** 取消后注册的回调立即执行；回调异常不影响取消状态。 */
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
        runListener(listener);
    }

    @Override
    public synchronized void removeCancelListener(Runnable listener) {
        if (listener != null) {
            cancelListeners.remove(listener);
        }
    }

    /** 只有第一个终态生效；返回 false 表示终态已由更早的路径确定。 */
    public synchronized boolean acknowledgeTerminal(String status) {
        if (state == State.FINISHED) {
            return false;
        }
        state = State.FINISHED;
        terminalStatus = ImageWorkbenchStatuses.normalize(status);
        return true;
    }

    public synchronized State getState() {
        return state;
    }

    public synchronized String getTerminalStatus() {
        return terminalStatus;
    }

    private void runListener(Runnable listener) {
        try {
            listener.run();
        } catch (RuntimeException ignored) {
            // 同 requestCancel：回调失败不能阻断取消。
        }
    }
}
