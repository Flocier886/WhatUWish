package com.flocier.domain.agent.runtime.llm;

import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.agent.RunCancelledException;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

/**
 * 把同步 LLM 调用接到 Run 取消信号上。
 *
 * <p>Spring AI 的 {@code OpenAiChatModel.call} 是阻塞调用；取消时中断当前调用线程，
 * 由底层 JDK HttpClient / RestClient 中止在途请求。即使底层未及时中止，调用方也会在
 * 取消后立即收到 {@link RunCancelledException}，不等待 600s 超时。</p>
 */
public final class LlmCallCancellation {

    private LlmCallCancellation() {
    }

    public static <T> T call(RunCancellationToken token, Supplier<T> call) {
        if (call == null) {
            throw new IllegalArgumentException("call must not be null");
        }
        if (token == null) {
            return call.get();
        }
        if (token.isCancelled()) {
            throw new RunCancelledException();
        }
        Thread caller = Thread.currentThread();
        Object stateLock = new Object();
        AtomicBoolean active = new AtomicBoolean(true);
        Runnable listener = () -> {
            // 与 finally 的 active=false 共用同一把锁：要么本次调用仍活跃并收到中断，
            // 要么调用已结束、绝不再向池化线程补中断。
            synchronized (stateLock) {
                if (active.get()) {
                    caller.interrupt();
                }
            }
        };
        token.onCancel(listener);
        try {
            T result = call.get();
            if (token.isCancelled()) {
                throw new RunCancelledException();
            }
            return result;
        } catch (RunCancelledException cancelled) {
            throw cancelled;
        } catch (RuntimeException failure) {
            if (token.isCancelled()) {
                throw new RunCancelledException();
            }
            throw failure;
        } finally {
            synchronized (stateLock) {
                active.set(false);
            }
            // 调用结束立即注销，避免长 Run 的监听器列表持续增长。
            token.removeCancelListener(listener);
            // 中断只用于中止本次调用，不能泄漏到后续工具/落账逻辑。
            Thread.interrupted();
        }
    }
}
