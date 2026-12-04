package com.flocier.domain.agent.runtime.agent;

/**
 * 协作式取消信号。执行循环只读该信号，不负责产生它；
 * 是否可取消、何时受理由应用层注册表决定。
 */
public interface RunCancellationToken {

    /** 用户已请求取消且尚未结束；执行链应尽快在检查点退出。 */
    boolean isCancelled();

    /**
     * 注册取消回调，用于移除排队任务或中止阻塞调用。
     * 默认实现只支持协作式轮询；已取消的连接会在注册时立即执行回调。
     */
    default void onCancel(Runnable listener) {
        if (listener != null && isCancelled()) {
            listener.run();
        }
    }

    /**
     * 移除取消回调。实现方应保证已触发/已清空的回调集合安全；默认实现无监听器可移除。
     * 调用方必须在一次阻塞调用结束后移除监听器，避免长 Run 累积闭包。
     */
    default void removeCancelListener(Runnable listener) {
        // 默认 token 不支持持久监听器，无需清理。
    }
}
