package com.flocier.test.image;

import com.flocier.domain.agent.image.cancel.ImageWorkbenchCancellationHandle;
import com.flocier.domain.agent.image.cancel.ImageWorkbenchCancellationRegistry;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.Assert;
import org.junit.Test;

/** 工作台取消句柄与进程内登记表的状态机语义。 */
public class ImageWorkbenchCancellationHandleTest {

    @Test
    public void shouldAcceptCancelOnlyOnceAndKeepDuplicateCancelling() {
        ImageWorkbenchCancellationHandle handle = new ImageWorkbenchCancellationHandle("execution-1");
        AtomicInteger invoked = new AtomicInteger();
        handle.onCancel(invoked::incrementAndGet);

        Assert.assertTrue(handle.requestCancel());
        Assert.assertFalse(handle.requestCancel());
        Assert.assertTrue(handle.isCancelling());
        Assert.assertTrue(handle.isCancelled());
        Assert.assertEquals(1, invoked.get());

        Assert.assertTrue(handle.acknowledgeTerminal("cancelled"));
        Assert.assertFalse(handle.acknowledgeTerminal("completed"));
        Assert.assertEquals("cancelled", handle.getTerminalStatus());
        Assert.assertFalse(handle.isCancelling());
        Assert.assertTrue(handle.isCancelled());
    }

    @Test
    public void shouldKeepNaturalCompletionWhenCancelArrivesFirst() {
        ImageWorkbenchCancellationHandle handle = new ImageWorkbenchCancellationHandle("execution-1");
        Assert.assertTrue(handle.requestCancel());
        Assert.assertTrue(handle.acknowledgeTerminal("completed"));

        Assert.assertEquals("completed", handle.getTerminalStatus());
        Assert.assertFalse(handle.isCancelled());
        Assert.assertFalse(handle.isCancelling());
    }

    @Test
    public void shouldRunLateListenerImmediatelyAndIgnoreListenerFailure() {
        ImageWorkbenchCancellationHandle handle = new ImageWorkbenchCancellationHandle("execution-1");
        AtomicInteger invoked = new AtomicInteger();
        handle.onCancel(() -> { throw new IllegalStateException("listener failed"); });
        Assert.assertTrue(handle.requestCancel());

        handle.onCancel(invoked::incrementAndGet);
        Assert.assertEquals(1, invoked.get());
        Assert.assertTrue(handle.isCancelled());

        handle.removeCancelListener(invoked::incrementAndGet);
    }

    @Test
    public void shouldRegisterOnlyOneActiveHandlePerExecution() {
        ImageWorkbenchCancellationRegistry registry = new ImageWorkbenchCancellationRegistry();
        Optional<ImageWorkbenchCancellationHandle> first = registry.register("execution-1");
        Assert.assertTrue(first.isPresent());
        Assert.assertTrue(registry.register("execution-1").isEmpty());
        Assert.assertTrue(registry.find("execution-1").isPresent());

        registry.remove("execution-1");
        Assert.assertTrue(registry.find("execution-1").isEmpty());
        Assert.assertTrue(registry.register("execution-1").isPresent());
    }

    @Test
    public void shouldKeepSingleCancelSignalUnderConcurrentCancelRequests() throws Exception {
        ImageWorkbenchCancellationHandle handle = new ImageWorkbenchCancellationHandle("execution-1");
        AtomicInteger signals = new AtomicInteger();
        handle.onCancel(signals::incrementAndGet);

        int threads = 8;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<Boolean>> futures = new ArrayList<>();
        try {
            for (int i = 0; i < threads; i++) {
                futures.add(pool.submit(() -> {
                    start.await(2, TimeUnit.SECONDS);
                    return handle.requestCancel();
                }));
            }
            start.countDown();
            int accepted = 0;
            for (Future<Boolean> future : futures) {
                if (future.get(5, TimeUnit.SECONDS)) {
                    accepted++;
                }
            }
            Assert.assertEquals(1, accepted);
            Assert.assertEquals(1, signals.get());
            Assert.assertTrue(handle.isCancelling());
            Assert.assertTrue(handle.isCancelled());
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    public void shouldAcknowledgeTerminalAtMostOnceUnderConcurrency() throws Exception {
        ImageWorkbenchCancellationHandle handle = new ImageWorkbenchCancellationHandle("execution-1");
        int threads = 6;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        List<Future<Boolean>> futures = new ArrayList<>();
        try {
            for (int i = 0; i < threads; i++) {
                String status = i % 2 == 0 ? "completed" : "cancelled";
                futures.add(pool.submit(() -> handle.acknowledgeTerminal(status)));
            }
            int acknowledged = 0;
            for (Future<Boolean> future : futures) {
                if (future.get(5, TimeUnit.SECONDS)) {
                    acknowledged++;
                }
            }
            Assert.assertEquals(1, acknowledged);
            Assert.assertEquals(ImageWorkbenchCancellationHandle.State.FINISHED, handle.getState());
            Assert.assertNotNull(handle.getTerminalStatus());
        } finally {
            pool.shutdownNow();
        }
    }
}
