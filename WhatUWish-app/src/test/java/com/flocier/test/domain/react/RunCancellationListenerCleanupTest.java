package com.flocier.test.domain.react;

import com.flocier.application.agent.execute.cancel.RunCancellationHandle;
import com.flocier.domain.agent.runtime.llm.LlmCallCancellation;
import org.junit.Assert;
import org.junit.Test;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/** T-57 P2-2：取消监听器在调用结束后注销，不再随 Run 步数累积。 */
public class RunCancellationListenerCleanupTest {

    @Test
    public void shouldNotInvokeRemovedListenerOnCancel() {
        RunCancellationHandle handle = new RunCancellationHandle("run-listener");
        AtomicBoolean called = new AtomicBoolean(false);
        Runnable listener = () -> called.set(true);

        handle.onCancel(listener);
        handle.removeCancelListener(listener);
        Assert.assertTrue(handle.requestCancel());

        Assert.assertFalse("已移除的监听器不得再被执行", called.get());
    }

    @Test
    public void llmCallShouldRemoveItsInterruptListenerAfterReturning() {
        RunCancellationHandle handle = new RunCancellationHandle("run-llm-listener");
        AtomicInteger calls = new AtomicInteger();

        String result = LlmCallCancellation.call(handle, () -> {
            calls.incrementAndGet();
            return "ok";
        });

        Assert.assertEquals("ok", result);
        Assert.assertEquals(1, calls.get());
        // 调用已返回，监听器应已注销；requestCancel 不应中断当前测试线程。
        Assert.assertTrue(handle.requestCancel());
        Assert.assertFalse("取消监听器不得泄漏到调用结束之后", Thread.interrupted());
    }
}
