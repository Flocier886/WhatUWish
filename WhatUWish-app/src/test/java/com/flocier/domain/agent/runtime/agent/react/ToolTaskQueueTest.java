package com.flocier.domain.agent.runtime.agent.react;

import org.junit.Test;

import java.util.List;
import java.util.Map;

import static com.flocier.domain.agent.runtime.agent.react.ToolTaskTestFixtures.entry;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

/** T-20261211-123：队列容量、公平顺序、移除与指标计数。 */
public class ToolTaskQueueTest {

    private final Object lock = new Object();
    private final ReActToolMetrics metrics = new ReActToolMetrics();
    private final RunQuotaTracker quotas = new RunQuotaTracker();

    @Test
    public void shouldRejectWhenCapacityReachedAndCountSubmitted() {
        ToolTaskQueue queue = new ToolTaskQueue(lock, 1, metrics);
        ToolTaskEntry first = entry("user-a", "run-a", 1);
        ToolTaskEntry second = entry("user-a", "run-a", 2);

        synchronized (lock) {
            assertTrue(queue.enqueue(first));
            assertFalse(queue.enqueue(second));
        }

        assertEquals(1, queue.size());
        Map<String, Object> snapshot = metrics.snapshot(null, null, null, 10);
        assertEquals(1L, totals(snapshot).get("submitted"));
        assertEquals(1, snapshot.get("queueDepth"));
    }

    @Test
    public void shouldPickLeastActiveUserThenFifoWithinSameUser() {
        ToolTaskQueue queue = new ToolTaskQueue(lock, 10, metrics);
        ToolTaskEntry a1 = entry("user-a", "run-a", 1);
        ToolTaskEntry a2 = entry("user-a", "run-a", 2);
        ToolTaskEntry b1 = entry("user-b", "run-b", 3);
        synchronized (lock) {
            queue.enqueue(a1);
            queue.enqueue(a2);
            queue.enqueue(b1);
        }

        synchronized (lock) {
            ToolTaskEntry first = queue.selectNext(8, 0, 8, 8, quotas);
            assertSame(a1, first);
            queue.remove(first);
            quotas.acquire(first.userKey, first.runKey);

            // A 已有 1 个活跃，B 为 0：即使 A2 先入队，B1 也应优先。
            ToolTaskEntry second = queue.selectNext(8, 1, 8, 8, quotas);
            assertSame(b1, second);
            queue.remove(second);
            quotas.acquire(second.userKey, second.runKey);

            // A/B 活跃数相同，按入队序号取 A2。
            assertSame(a2, queue.selectNext(8, 2, 8, 8, quotas));
        }
    }

    @Test
    public void shouldKeepFifoOrderWithinSameUserWhenActivityIsEqual() {
        ToolTaskQueue queue = new ToolTaskQueue(lock, 10, metrics);
        ToolTaskEntry a1 = entry("user-a", "run-a", 1);
        ToolTaskEntry a2 = entry("user-a", "run-a", 2);
        ToolTaskEntry a3 = entry("user-a", "run-a", 3);
        synchronized (lock) {
            queue.enqueue(a1);
            queue.enqueue(a2);
            queue.enqueue(a3);

            assertSame(a1, queue.selectNext(8, 0, 8, 8, quotas));
            queue.remove(a1);
            assertSame(a2, queue.selectNext(8, 0, 8, 8, quotas));
            queue.remove(a2);
            assertSame(a3, queue.selectNext(8, 0, 8, 8, quotas));
        }
    }

    @Test
    public void shouldRemoveByRunAndDrainAll() {
        ToolTaskQueue queue = new ToolTaskQueue(lock, 10, metrics);
        ToolTaskEntry a1 = entry("user-a", "run-a", 1);
        ToolTaskEntry a2 = entry("user-a", "run-a", 2);
        ToolTaskEntry b1 = entry("user-b", "run-b", 3);
        synchronized (lock) {
            queue.enqueue(a1);
            queue.enqueue(a2);
            queue.enqueue(b1);

            List<ToolTaskEntry> cancelled = queue.removeByRun("run-a");
            assertEquals(List.of(a1, a2), cancelled);
            assertEquals(1, queue.size());

            List<ToolTaskEntry> drained = queue.drainAll();
            assertEquals(List.of(b1), drained);
            assertEquals(0, queue.size());
        }
    }

    @Test
    public void shouldExpireQueuedTasksWithoutLeakingQueueDepth() {
        ToolTaskQueue queue = new ToolTaskQueue(lock, 10, metrics);
        ToolTaskEntry first = entry("user-a", "run-a", 1);
        ToolTaskEntry second = entry("user-b", "run-b", 2);
        synchronized (lock) {
            queue.enqueue(first);
            queue.enqueue(second);

            List<ToolTaskEntry> expired = queue.expire(0L, System.nanoTime());
            assertEquals(List.of(first, second), expired);
            assertEquals(0, queue.size());
        }
        assertEquals(0, metrics.snapshot(null, null, null, 10).get("queueDepth"));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> totals(Map<String, Object> snapshot) {
        return (Map<String, Object>) snapshot.get("totals");
    }
}
