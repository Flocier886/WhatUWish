package com.flocier.application.agent.runtimeevent.live;

import com.flocier.domain.agent.runtime.event.LlmStreamDeltaPayload;
import com.flocier.domain.agent.runtime.event.RunCancelledPayload;
import com.flocier.domain.agent.runtime.event.RunCompletedPayload;
import com.flocier.domain.agent.runtime.event.RunStartedPayload;
import com.flocier.domain.agent.runtime.event.RunStatusPayload;
import com.flocier.domain.agent.runtime.event.ReportContentDeltaPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.ToolProgressPayload;
import com.flocier.domain.agent.runtime.event.ArtifactCreatedPayload;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

class RuntimeEventSessionRegistryTest {

    @Test
    void assignsSequenceDeduplicatesFactsAndProtectsTerminalState() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        List<RuntimeEvent> events = new ArrayList<>();
        registry.subscribe(scope, new RuntimeEventSubscriber() {
            @Override public void onEvent(RuntimeEvent event) { throw new IllegalStateException("simulated subscriber failure"); }
        });
        registry.subscribe(scope, new RuntimeEventSubscriber() {
            @Override public void onEvent(RuntimeEvent event) { events.add(event); }
        });

        registry.publish(draft(scope, RuntimeEventType.RUN_STARTED, new RunStartedPayload("RUNNING", "task")));
        registry.publish(draft(scope, RuntimeEventType.RUN_STARTED, new RunStartedPayload("RUNNING", "task")));
        registry.publish(draft(scope, RuntimeEventType.RUN_STATUS, new RunStatusPayload("RUNNING", "working")));
        registry.publish(draft(scope, RuntimeEventType.RUN_COMPLETED, new RunCompletedPayload("COMPLETED", "done", List.of(), null)));
        registry.publish(draft(scope, RuntimeEventType.RUN_STATUS, new RunStatusPayload("RUNNING", "late")));

        assertEquals(3, events.size());
        assertEquals(1L, events.get(0).getSequence());
        assertEquals(RuntimeEvent.SCHEMA_VERSION_V1, events.get(0).getSchemaVersion());
        assertEquals(2L, events.get(1).getSequence());
        assertEquals(3L, events.get(2).getSequence());
        assertEquals(RuntimeEventType.RUN_COMPLETED, events.get(2).getEventType());
    }

    @Test
    void mapsArtifactWithWhitelistOnly() {
        ArtifactLedgerEntity artifact = ArtifactLedgerEntity.builder()
                .artifactId("artifact-1").runId("run").sessionId("session").requestId("request")
                .artifactName("report.pdf").artifactType("file").sourceId("artifact:report")
                .visibility("visible").storageRef("internal/path").storageKey("secret-key")
                .downloadUrl("https://example.test/download").previewUrl("https://example.test/preview")
                .contentSummary("safe summary").createdAt(Instant.now()).build();

        ArtifactCreatedPayload payload = (ArtifactCreatedPayload) new RuntimeEventMapper()
                .artifactCreated(artifact, "agent").getPayload();

        String serialized = com.alibaba.fastjson.JSON.toJSONString(payload);
        assertEquals("artifact-1", payload.getArtifactId());
        assertEquals("VISIBLE", payload.getVisibility());
        assertFalse(serialized.contains("storageRef"));
        assertFalse(serialized.contains("storageKey"));
        assertFalse(serialized.contains("downloadUrl"));
        assertFalse(serialized.contains("previewUrl"));
    }

    @Test
    void preservesPersistedProgressIdentityAndDeduplicatesIt() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        List<RuntimeEvent> events = new ArrayList<>();
        registry.subscribe(scope, new RuntimeEventSubscriber() {
            @Override
            public void onEvent(RuntimeEvent event) {
                events.add(event);
            }
        });
        ToolProgressPayload payload = new ToolProgressPayload(
                "persisted-fact-1", "tool-1", "deep_search_tool", 1,
                "search_completed", "completed", "search complete", null,
                "deep_search.search_results.v1", "1", java.util.Map.of()
        );
        RuntimeEventDraft draft = RuntimeEventDraft.persistedToolProgress(
                "persisted-fact-1", Instant.now(), "session", "run", "request", "agent", payload
        );

        registry.publish(draft);
        registry.publish(draft);

        assertEquals(1, events.size());
        assertEquals("persisted-fact-1", events.get(0).getEventId());
        assertEquals("persisted-fact-1", ((ToolProgressPayload) events.get(0).getPayload()).getRuntimeEventId());
    }

    @Test
    void publishesReportLiveDeltaWithTemporaryIdentityAndWithoutFactDeduplication() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        List<RuntimeEvent> events = new ArrayList<>();
        registry.subscribe(scope, new RuntimeEventSubscriber() {
            @Override
            public void onEvent(RuntimeEvent event) {
                events.add(event);
            }
        });

        ReportContentDeltaPayload payload = new ReportContentDeltaPayload(
                "tool-report-1",
                "report_tool",
                "html",
                1,
                "<h1>仍是纯文本草稿</h1>"
        );
        RuntimeEventDraft draft = draft(scope, RuntimeEventType.REPORT_CONTENT_DELTA, payload);

        registry.publish(draft);
        registry.publish(draft);

        assertEquals(2, events.size());
        assertEquals(RuntimeEventType.REPORT_CONTENT_DELTA, events.get(0).getEventType());
        assertEquals(1L, events.get(0).getSequence());
        assertEquals(2L, events.get(1).getSequence());
        assertFalse(events.get(0).getEventId().isBlank());
        assertFalse(events.get(0).getEventId().equals(events.get(1).getEventId()));
        assertEquals(null, draft.factKey());
    }

    @Test
    void serializesConcurrentPublicationForOneRun() throws Exception {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        List<RuntimeEvent> events = java.util.Collections.synchronizedList(new ArrayList<>());
        registry.subscribe(scope, new RuntimeEventSubscriber() {
            @Override public void onEvent(RuntimeEvent event) { events.add(event); }
        });
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        for (int index = 0; index < 2; index++) {
            final int eventNo = index;
            executor.submit(() -> {
                ready.countDown();
                try {
                    start.await(3, TimeUnit.SECONDS);
                    registry.publish(draft(scope, RuntimeEventType.RUN_STATUS,
                            new RunStatusPayload("RUNNING", "parallel-" + eventNo)));
                } catch (InterruptedException exception) {
                    Thread.currentThread().interrupt();
                }
            });
        }
        assertEquals(true, ready.await(3, TimeUnit.SECONDS));
        start.countDown();
        executor.shutdown();
        assertEquals(true, executor.awaitTermination(3, TimeUnit.SECONDS));

        assertEquals(2, events.size());
        assertEquals(1L, events.get(0).getSequence());
        assertEquals(2L, events.get(1).getSequence());
    }

    @Test
    void buffersTwentyThousandDeltaCharactersForResumeAfterSubscriberLeaves() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        RuntimeEventSubscription subscription = registry.subscribe(scope, event -> { });
        subscription.close();

        for (int chunk = 1; chunk <= 10; chunk++) {
            registry.publish(delta(scope, "llm-live", chunk, "中".repeat(2000)));
        }

        assertTrue(registry.hasLiveSession(scope.getRunId()), "最后订阅者离开后 Session 仍应保留");
        RuntimeEventSessionRegistry.BacklogStats stats = registry.backlogStats(scope.getRunId());
        assertEquals(10, stats.events());
        assertTrue(stats.bytes() > 20_000, "20k 文本必须完整保留在缓冲中");
        assertEquals(0L, stats.evictedEvents());

        RuntimeEventLiveAttachment attachment = registry.attach(scope, event -> { }, true).orElseThrow();
        List<RuntimeEvent> backlog = attachment.backlog();
        assertEquals(10, backlog.size());
        int totalChars = 0;
        for (int index = 0; index < backlog.size(); index++) {
            LlmStreamDeltaPayload payload = (LlmStreamDeltaPayload) backlog.get(index).getPayload();
            assertEquals(index + 1, payload.getChunkIndex());
            totalChars += payload.getText().length();
        }
        assertEquals(20_000, totalChars);
        attachment.subscription().close();
    }

    @Test
    void backlogBytesMatchSerializedEventUtf8Length() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        List<RuntimeEvent> events = new ArrayList<>();
        registry.subscribe(scope, events::add);

        registry.publish(delta(scope, "llm-utf8", 1, "中文😀 \"quoted\" \\ slash\nline"));
        ArtifactPreviewDescriptor preview = ArtifactPreviewDescriptor.textV1();
        ArtifactCreatedPayload artifact = new ArtifactCreatedPayload(
                "artifact-1", "reference-1", "notes.txt", "text", "text/plain", 12L, "summary", "visible",
                "tool-invocation-1", "artifact_save", "AVAILABLE", preview, true, true);
        registry.publish(draft(scope, RuntimeEventType.ARTIFACT_CREATED, artifact));
        registry.publish(draft(scope, RuntimeEventType.RUN_STATUS, new RunStatusPayload("RUNNING", "状态")));

        long expectedBytes = 0L;
        for (RuntimeEvent event : events) {
            expectedBytes += com.alibaba.fastjson.JSON.toJSONString(
                            event, com.alibaba.fastjson.serializer.SerializerFeature.DisableCircularReferenceDetect)
                    .getBytes(java.nio.charset.StandardCharsets.UTF_8).length;
        }
        RuntimeEventSessionRegistry.BacklogStats stats = registry.backlogStats("run");
        assertEquals(3, stats.events());
        assertEquals(expectedBytes, stats.bytes(),
                "流式字节统计必须与旧序列化口径完全一致");
    }

    @Test
    void backlogEvictsOldestFramesWhenEventCapIsExceeded() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        registry.subscribe(scope, event -> { }).close();

        int total = RuntimeEventSessionRegistry.MAX_BACKLOG_EVENTS + 7;
        for (int index = 1; index <= total; index++) {
            registry.publish(draft(scope, RuntimeEventType.RUN_STATUS,
                    new RunStatusPayload("RUNNING", "event-" + index)));
        }

        RuntimeEventSessionRegistry.BacklogStats stats = registry.backlogStats(scope.getRunId());
        assertEquals(RuntimeEventSessionRegistry.MAX_BACKLOG_EVENTS, stats.events());
        assertEquals(7L, stats.evictedEvents());
        RuntimeEventLiveAttachment attachment = registry.attach(scope, event -> { }, true).orElseThrow();
        assertEquals(8L, attachment.backlog().get(0).getSequence());
        assertEquals((long) total, attachment.backlog().get(attachment.backlog().size() - 1).getSequence());
        attachment.subscription().close();
    }

    @Test
    void backlogEvictsOldestFramesWhenByteCapIsExceeded() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        registry.subscribe(scope, event -> { }).close();

        for (int chunk = 1; chunk <= 200; chunk++) {
            registry.publish(delta(scope, "llm-big", chunk, "中".repeat(2000)));
        }

        RuntimeEventSessionRegistry.BacklogStats stats = registry.backlogStats(scope.getRunId());
        assertTrue(stats.events() < 200, "字节上限必须生效");
        assertTrue(stats.evictedEvents() > 0);
        assertTrue(stats.bytes() <= RuntimeEventSessionRegistry.MAX_BACKLOG_BYTES);
        RuntimeEventLiveAttachment attachment = registry.attach(scope, event -> { }, true).orElseThrow();
        List<RuntimeEvent> backlog = attachment.backlog();
        LlmStreamDeltaPayload newest = (LlmStreamDeltaPayload) backlog.get(backlog.size() - 1).getPayload();
        LlmStreamDeltaPayload oldest = (LlmStreamDeltaPayload) backlog.get(0).getPayload();
        assertEquals(200, newest.getChunkIndex(), "最新帧不得被淘汰");
        assertTrue(oldest.getChunkIndex() > 1, "只淘汰最旧帧");
        attachment.subscription().close();
    }

    @Test
    void terminalSessionIsRetainedUntilIdleTtlThenReaped() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        registry.subscribe(scope, event -> { }).close();
        registry.publish(draft(scope, RuntimeEventType.RUN_COMPLETED,
                new RunCompletedPayload("COMPLETED", "done", List.of(), null)));

        assertTrue(registry.hasLiveSession(scope.getRunId()));
        assertEquals(1, registry.backlogStats(scope.getRunId()).events());
        assertEquals(0, registry.sweepIdleSessions(Duration.ofMinutes(1)), "默认 TTL 内不得回收终态 Session");
        assertEquals(1, registry.sweepIdleSessions(Duration.ZERO));
        assertFalse(registry.hasLiveSession(scope.getRunId()));
    }

    @Test
    void cancelledSessionIsAlsoRetainedUntilIdleTtl() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        registry.subscribe(scope, event -> { }).close();
        registry.publish(draft(scope, RuntimeEventType.RUN_CANCELLED,
                new RunCancelledPayload("CANCELLED", "用户已停止运行")));

        assertTrue(registry.hasLiveSession(scope.getRunId()));
        assertEquals(1, registry.backlogStats(scope.getRunId()).events());
        assertEquals(0, registry.sweepIdleSessions(Duration.ofMinutes(1)));
        assertEquals(1, registry.sweepIdleSessions(Duration.ZERO));
    }

    @Test
    void sessionWithSubscriberIsNotReapedByIdleSweep() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        RuntimeEventSubscription subscription = registry.subscribe(scope, event -> { });

        assertEquals(0, registry.sweepIdleSessions(Duration.ZERO));
        assertTrue(registry.hasLiveSession(scope.getRunId()));
        subscription.close();
        assertEquals(1, registry.sweepIdleSessions(Duration.ZERO));
    }

    @Test
    void lateAbortOfOldSubscriptionKeepsNewSubscriberAndBacklog() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        RuntimeEventSubscription old = registry.subscribe(scope, event -> { });
        old.close();

        List<RuntimeEvent> received = new ArrayList<>();
        RuntimeEventLiveAttachment attachment = registry.attach(scope, received::add, true).orElseThrow();
        old.close();

        registry.publish(draft(scope, RuntimeEventType.RUN_STATUS, new RunStatusPayload("RUNNING", "after-abort")));

        assertEquals(1, received.size());
        attachment.subscription().close();
    }

    @Test
    void assignsSessionSeqAcrossConsecutiveRunsAndKeepsEnvelopeUnchanged() {
        ISessionLedgerRepository repository = mock(ISessionLedgerRepository.class);
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry(new SessionEventClock(repository));
        RuntimeEventScope firstRun = new RuntimeEventScope("session", "run-1", "request-1", "agent");
        RuntimeEventScope secondRun = new RuntimeEventScope("session", "run-2", "request-2", "agent");
        List<RuntimeEvent> events = new java.util.ArrayList<>();
        registry.subscribe(firstRun, events::add);
        registry.subscribe(secondRun, events::add);

        registry.publish(draft(firstRun, RuntimeEventType.RUN_STARTED, new RunStartedPayload("RUNNING", "task")));
        registry.publish(delta(firstRun, "llm-1", 1, "a"));
        registry.publish(draft(secondRun, RuntimeEventType.RUN_STARTED, new RunStartedPayload("RUNNING", "task")));

        assertEquals(1L, registry.sessionSeq("run-1", events.get(0).getEventId()));
        assertEquals(2L, registry.sessionSeq("run-1", events.get(1).getEventId()));
        assertEquals(3L, registry.sessionSeq("run-2", events.get(2).getEventId()),
                "同会话跨 Run 必须连续递增");
        String envelope = com.alibaba.fastjson.JSON.toJSONString(events.get(0));
        assertFalse(envelope.contains("eventSeq"), "会话 seq 不得进入 RuntimeEvent 信封");
        assertFalse(envelope.contains("sessionSeq"), "会话 seq 不得进入 RuntimeEvent 信封");
    }

    @Test
    void durableEventsPersistWatermarkWhileDeltaAndProgressOnlyTakeNumbers() {
        ISessionLedgerRepository repository = mock(ISessionLedgerRepository.class);
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry(new SessionEventClock(repository));
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        registry.subscribe(scope, event -> { });

        registry.publish(draft(scope, RuntimeEventType.RUN_STARTED, new RunStartedPayload("RUNNING", "task")));
        registry.publish(delta(scope, "llm-1", 1, "delta"));
        registry.publish(draft(scope, RuntimeEventType.RUN_STATUS, new RunStatusPayload("RUNNING", "working")));
        registry.publish(draft(scope, RuntimeEventType.LLM_RESPONSE,
                new LlmResponsePayload("llm-1", 1, "model", "chat", "answer")));

        ArgumentCaptor<Long> persisted = ArgumentCaptor.forClass(Long.class);
        verify(repository, times(2)).bumpEventSeq(eq("session"), persisted.capture());
        assertEquals(List.of(1L, 4L), persisted.getAllValues(),
                "delta 与 RUN_STATUS 只占号，不回写水位");
    }

    @Test
    void durablePersistFailureDoesNotBlockSubscriberDelivery() {
        ISessionLedgerRepository repository = mock(ISessionLedgerRepository.class);
        doThrow(new IllegalStateException("write down")).when(repository).bumpEventSeq(eq("session"), anyLong());
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry(new SessionEventClock(repository));
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        List<RuntimeEvent> events = new java.util.ArrayList<>();
        registry.subscribe(scope, events::add);

        registry.publish(draft(scope, RuntimeEventType.RUN_STARTED, new RunStartedPayload("RUNNING", "task")));

        assertEquals(1, events.size());
        assertEquals(RuntimeEventType.RUN_STARTED, events.get(0).getEventType());
    }

    @Test
    void backlogSnapshotCarriesSessionSeqAndIsBoundedByEviction() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeEventScope scope = new RuntimeEventScope("session", "run", "request", "agent");
        registry.subscribe(scope, event -> { }).close();

        for (int index = 1; index <= 3; index++) {
            registry.publish(delta(scope, "llm-live", index, "chunk-" + index));
        }
        RuntimeEventLiveAttachment snapshot = registry.attach(scope, event -> { }, true).orElseThrow();
        assertEquals(List.of(1L, 2L, 3L), snapshot.backlogSessionSeq());
        snapshot.subscription().close();

        int overflow = RuntimeEventSessionRegistry.MAX_BACKLOG_EVENTS + 3;
        List<RuntimeEvent> events = new java.util.ArrayList<>();
        registry.subscribe(scope, events::add);
        for (int index = 1; index <= overflow; index++) {
            registry.publish(draft(scope, RuntimeEventType.RUN_STATUS, new RunStatusPayload("RUNNING", "e-" + index)));
        }
        assertEquals(0L, registry.sessionSeq("run", events.get(0).getEventId()), "淘汰帧的旁路映射必须同步移除");
        assertTrue(registry.sessionSeq("run", events.get(events.size() - 1).getEventId()) > 0L);
    }

    private RuntimeEventDraft delta(RuntimeEventScope scope, String llmInvocationId, int chunkIndex, String text) {
        return new RuntimeEventDraft(RuntimeEventType.LLM_STREAM_DELTA, Instant.now(),
                scope.getSessionId(), scope.getRunId(), scope.getRequestId(), scope.getAgentId(),
                new LlmStreamDeltaPayload(llmInvocationId, 1, LlmStreamDeltaPayload.CHANNEL_CONTENT,
                        chunkIndex, text));
    }

    private RuntimeEventDraft draft(RuntimeEventScope scope, RuntimeEventType type, RuntimeEventPayload payload) {
        return new RuntimeEventDraft(type, Instant.now(), scope.getSessionId(), scope.getRunId(), scope.getRequestId(), scope.getAgentId(), payload);
    }
}
