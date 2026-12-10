package com.flocier.application.agent.execute.inject;

import com.flocier.domain.agent.runtime.agent.inject.RunInjectRegistry;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 队列顺序、取空、注销与并发 offer/drain 不丢不重。 */
class RunInjectRegistryTest {

    private final RunInjectRegistry registry = new RunInjectRegistry();

    @Test
    void sameRunKeepsSubmissionOrderAndDrainEmptiesQueue() {
        registry.offer("run-1", "first");
        registry.offer("run-1", "second");
        registry.offer("run-1", "third");

        assertEquals(List.of("first", "second", "third"), registry.drain("run-1"));
        assertEquals(List.of(), registry.drain("run-1"));
        assertEquals(0, registry.pending("run-1"));
    }

    @Test
    void runsAreIsolatedAndRemoveDropsOnlyThatRun() {
        registry.offer("run-1", "one");
        registry.offer("run-2", "two");

        registry.remove("run-1");

        assertEquals(List.of(), registry.drain("run-1"));
        assertEquals(List.of("two"), registry.drain("run-2"));
        assertEquals(0, registry.pending("run-1"));
    }

    @Test
    void repeatedRemoveIsIdempotentAndUnknownRunDrainsEmpty() {
        registry.offer("run-1", "one");

        registry.remove("run-1");
        registry.remove("run-1");

        assertEquals(List.of(), registry.drain("run-1"));
        assertEquals(List.of(), registry.drain("run-unknown"));
        assertEquals(0, registry.pending("run-unknown"));
    }

    @Test
    void blankGuidanceIsRejectedBeforeQueueing() {
        assertThrows(IllegalArgumentException.class, () -> registry.offer("run-1", "   "));
        assertThrows(IllegalArgumentException.class, () -> registry.offer(" ", "hello"));
        assertEquals(0, registry.pending("run-1"));
    }

    @Test
    void guidanceIsWrappedAsSystemReminder() {
        String formatted = RunInjectRegistry.formatGuidance("check official docs");

        assertTrue(formatted.startsWith("<system-reminder>"));
        assertTrue(formatted.endsWith("</system-reminder>"));
        assertTrue(formatted.contains("mid-run guidance: check official docs"));
    }

    @Test
    void concurrentOfferAndDrainLoseNothingAndDeliverNothingTwice() throws Exception {
        int producers = 6;
        int perProducer = 300;
        ExecutorService pool = Executors.newFixedThreadPool(producers + 1);
        CountDownLatch start = new CountDownLatch(1);
        CountDownLatch produced = new CountDownLatch(producers);
        List<String> collected = Collections.synchronizedList(new ArrayList<>());
        try {
            Future<?> drainer = pool.submit(() -> {
                start.await();
                while (produced.getCount() > 0) {
                    collected.addAll(registry.drain("run-1"));
                    Thread.yield();
                }
                return null;
            });
            List<Future<?>> producerFutures = new ArrayList<>();
            for (int producer = 0; producer < producers; producer++) {
                final int id = producer;
                producerFutures.add(pool.submit(() -> {
                    start.await();
                    for (int item = 0; item < perProducer; item++) {
                        registry.offer("run-1", "p" + id + "-" + item);
                    }
                    produced.countDown();
                    return null;
                }));
            }
            start.countDown();
            for (Future<?> future : producerFutures) {
                future.get(10, TimeUnit.SECONDS);
            }
            drainer.get(10, TimeUnit.SECONDS);
            // 生产结束后做最后一次 drain，捕获与 drainer 退出竞争而遗留的消息。
            collected.addAll(registry.drain("run-1"));
        } finally {
            pool.shutdownNow();
        }

        assertEquals(producers * perProducer, collected.size());
        Map<String, Long> counts = collected.stream()
                .collect(Collectors.groupingBy(text -> text, Collectors.counting()));
        assertEquals(producers * perProducer, counts.size());
        assertTrue(counts.values().stream().allMatch(count -> count == 1L));
        assertEquals(0, registry.pending("run-1"));
    }
}
