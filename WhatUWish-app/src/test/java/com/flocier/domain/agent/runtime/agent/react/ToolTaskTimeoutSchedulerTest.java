package com.flocier.domain.agent.runtime.agent.react;

import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import org.junit.Test;

import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import static com.flocier.domain.agent.runtime.agent.react.ToolTaskTestFixtures.entry;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/** T-20261211-123：排队超时触发、稳定拒绝码与超时指标。 */
public class ToolTaskTimeoutSchedulerTest {

    @Test
    public void shouldCompleteQueuedTaskWithStableTimeoutCode() throws Exception {
        Object lock = new Object();
        ReActToolMetrics metrics = new ReActToolMetrics();
        ToolTaskQueue queue = new ToolTaskQueue(lock, 10, metrics);
        AtomicBoolean shutdown = new AtomicBoolean();
        ToolTaskEntry task = entry("user-a", "run-a", 1);
        synchronized (lock) {
            queue.enqueue(task);
        }

        ToolTaskTimeoutScheduler scheduler =
                new ToolTaskTimeoutScheduler(lock, queue, metrics, 30L, shutdown);
        scheduler.start();
        try {
            ToolExecutionResult result = task.future.get(2, TimeUnit.SECONDS);
            assertFalse(result.isSuccess());
            assertEquals(ReActToolBatchExecutor.QUEUE_TIMEOUT, result.getErrorCode());
            assertTrue(result.getLlmObservation().contains("排队超时"));
            assertEquals(0, queue.size());
            assertEquals(1L, totals(metrics.snapshot(null, null, null, 10)).get("timeout"));
        } finally {
            scheduler.shutdownNow();
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> totals(Map<String, Object> snapshot) {
        return (Map<String, Object>) snapshot.get("totals");
    }
}
