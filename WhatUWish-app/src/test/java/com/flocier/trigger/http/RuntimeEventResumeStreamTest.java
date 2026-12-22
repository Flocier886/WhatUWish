package com.flocier.trigger.http;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeHistoryEventDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventLiveAttachment;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventScope;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSessionRegistry;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.runtime.event.ArtifactCreatedPayload;
import com.flocier.domain.agent.runtime.event.LlmFailedPayload;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.LlmStreamDeltaPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RunCompletedPayload;
import com.flocier.domain.agent.runtime.event.RunFailedPayload;
import com.flocier.domain.agent.runtime.event.RunStatusPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.ToolResultPayload;
import com.flocier.domain.agent.runtime.event.ToolStartedPayload;
import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Consumer;
import org.junit.Test;
import org.springframework.http.MediaType;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * 续流合并协议：先订阅缓冲、再补发持久化 replay、按业务身份去重、sequence 重排。
 * 直接驱动 package-private 的 SSE 适配器，不依赖 MVC 容器。
 */
public class RuntimeEventResumeStreamTest {

    private static final String SESSION_ID = "sess-demo";
    private static final String RUN_ID = "run-demo";
    private static final String REQUEST_ID = "req-demo";
    private static final String AGENT_ID = "agent-demo";

    @Test
    public void replaysPersistedEventsAfterKnownCursor() {
        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(
                llmEvent("event-1", 1, "llm-1"),
                llmEvent("event-2", 2, "llm-2"),
                llmEvent("event-3", 3, "llm-3")));

        RuntimeEventSseEmitterSubscription.Resume stream = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        stream.begin(run, "event-1", true);

        List<JSONObject> events = emitter.events();
        assertEquals(2, events.size());
        assertEquals("event-2", events.get(0).getString("eventId"));
        assertEquals(2, events.get(0).getIntValue("sequence"));
        assertEquals("event-3", events.get(1).getString("eventId"));
        stream.close();
    }

    @Test
    public void unknownCursorReplaysFromFirstPersistedEvent() {
        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(
                llmEvent("event-1", 1, "llm-1"),
                llmEvent("event-2", 2, "llm-2")));

        RuntimeEventSseEmitterSubscription.Resume stream = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        stream.begin(run, "live-random-uuid-not-in-replay", true);

        assertEquals(2, emitter.events().size());
        assertFalse(emitter.hasCompleted());
        stream.close();
    }

    @Test
    public void bufferedLiveEventsDedupeAgainstPersistedFactsAndRemapSequence() {
        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));

        RuntimeEventSseEmitterSubscription.Resume stream = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        // 订阅后、读取 replay 前：同一条已持久化事实的实时副本，不应重复发送。
        publish(registry, RuntimeEventType.LLM_RESPONSE, new LlmResponsePayload("llm-1", 1, "model", "chat", "text"));
        // 尚未进入持久化快照的新工具调用，应按到达顺序补发。
        publish(registry, RuntimeEventType.TOOL_STARTED,
                new ToolStartedPayload("tool-9", "call-9", "llm-2", 2, "web_search", "RUNNING", "PERSISTED", "{}"));
        stream.begin(run, null, true);

        List<JSONObject> events = emitter.events();
        assertEquals(2, events.size());
        assertEquals("event-1", events.get(0).getString("eventId"));
        assertEquals(1, events.get(0).getIntValue("sequence"));
        assertEquals("TOOL_STARTED", events.get(1).getString("eventType"));
        assertEquals(2, events.get(1).getIntValue("sequence"));

        // 切到实时尾部后继续按重排 sequence 递增。
        publish(registry, RuntimeEventType.LLM_RESPONSE,
                new LlmResponsePayload("llm-2", 2, "model", "chat", "next"));
        List<JSONObject> afterLive = emitter.events();
        assertEquals(3, afterLive.size());
        assertEquals(3, afterLive.get(2).getIntValue("sequence"));
        stream.close();
    }

    @Test
    public void bufferedLiveLlmFailedDedupesAgainstPersistedFailedStep() {
        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        LlmFailedPayload failed = new LlmFailedPayload("llm-fail-1", 1, "demo-model", "react_tool_ask",
                "FAILED", "LLM_SERVER_ERROR", "大模型服务暂时不可用", 250L);
        RuntimeRunReplayDTO run = run("FAILED", List.of(
                historyEvent("event-1", 1, RuntimeEventType.LLM_FAILED, failed)));

        RuntimeEventSseEmitterSubscription.Resume stream = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        // 订阅后、读取 replay 前：同一条失败事实的实时副本。
        publish(registry, RuntimeEventType.LLM_FAILED, failed);
        stream.begin(run, "event-1", true);

        assertTrue("已持久化的 LLM_FAILED 不得重复发送", emitter.events().isEmpty());
        stream.close();
    }

    @Test
    public void terminalLiveEventIsForwardedThenClosesWithoutFurtherEvents() {
        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));

        RuntimeEventSseEmitterSubscription.Resume stream = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        stream.begin(run, null, true);
        publish(registry, RuntimeEventType.RUN_COMPLETED,
                new RunCompletedPayload("COMPLETED", "done", List.of(), null));

        List<JSONObject> events = emitter.events();
        assertEquals(2, events.size());
        assertEquals("RUN_COMPLETED", events.get(1).getString("eventType"));
        assertEquals(2, events.get(1).getIntValue("sequence"));
        assertTrue(emitter.hasCompleted());

        publish(registry, RuntimeEventType.LLM_RESPONSE,
                new LlmResponsePayload("llm-late", 3, "model", "chat", "late"));
        assertEquals(2, emitter.events().size());
    }

    @Test
    public void terminalReplaySendsTerminalEventThenCloses() {
        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("COMPLETED", List.of(
                llmEvent("event-1", 1, "llm-1"),
                historyEvent("event-2", 2, RuntimeEventType.RUN_COMPLETED,
                        new RunCompletedPayload("COMPLETED", "done", List.of(), null))));

        RuntimeEventSseEmitterSubscription.Resume stream = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        stream.begin(run, null, true);

        assertEquals(2, emitter.events().size());
        assertTrue(emitter.hasCompleted());
    }

    @Test
    public void bufferedEventsAreNotSentAfterTerminalPrefix() {
        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("COMPLETED", List.of(
                llmEvent("event-1", 1, "llm-1"),
                historyEvent("event-2", 2, RuntimeEventType.RUN_COMPLETED,
                        new RunCompletedPayload("COMPLETED", "done", List.of(), null))));

        RuntimeEventSseEmitterSubscription.Resume stream = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        publish(registry, RuntimeEventType.LLM_RESPONSE,
                new LlmResponsePayload("late-llm", 3, "model", "chat", "late"));
        stream.begin(run, null, true);

        List<JSONObject> events = emitter.events();
        assertEquals(2, events.size());
        assertEquals("RUN_COMPLETED", events.get(1).getString("eventType"));
        assertTrue(emitter.hasCompleted());
    }

    @Test
    public void heartbeatFrameIsWrittenOnceStreamStarted() {
        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));

        RuntimeEventSseEmitterSubscription.Resume stream = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        stream.onHeartbeat();
        assertTrue("心跳不应早于补发前缀", emitter.rawFrames().isEmpty());
        stream.begin(run, null, true);
        stream.onHeartbeat();
        assertTrue(emitter.rawFrames().stream().anyMatch(frame -> frame.startsWith(": heartbeat ")));
        stream.close();
    }

    @Test
    public void workerGoneAfterReplayClosesStreamWithoutTerminalEvent() {
        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));

        RuntimeEventSseEmitterSubscription.Resume stream = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        stream.begin(run, null, false);

        assertEquals(1, emitter.events().size());
        assertTrue(emitter.hasCompleted());
    }

    @Test
    public void artifactCreatedFrameSerializesSharedPreviewWithoutRef() {
        ArtifactPreviewDescriptor preview = ArtifactPreviewDescriptor.textV1();
        ArtifactCreatedPayload payload = new ArtifactCreatedPayload(
                "artifact-1", "reference-1", "notes.txt", "text", "text/plain", 12L, "summary", "visible",
                "tool-invocation-1", "artifact_save", "AVAILABLE", preview, true, true);
        RuntimeEvent event = new RuntimeEvent("v1", "event-1", 1, RuntimeEventType.ARTIFACT_CREATED,
                Instant.parse("2026-12-01T08:00:00Z"), SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID, payload);

        String frame = RuntimeEventSseEmitterSubscription.frame(event);

        assertFalse(frame.contains("$ref"));
        JSONObject body = data(frame).getJSONObject("payload");
        assertEquals("text", body.getJSONObject("preview").getString("kind"));
        assertEquals("text", body.getJSONObject("view").getJSONObject("preview").getString("kind"));
        assertTrue(body.getJSONObject("view").getJSONObject("capabilities").getBooleanValue("preview"));
    }

    @Test
    public void artifactCreatedHistoryFrameKeepsResolvedPreview() {
        ArtifactPreviewDescriptor preview = ArtifactPreviewDescriptor.textV1();
        ArtifactCreatedPayload payload = new ArtifactCreatedPayload(
                "artifact-1", "reference-1", "notes.txt", "text", "text/plain", 12L, "summary", "visible",
                "tool-invocation-1", "artifact_save", "AVAILABLE", preview, true, true);
        RuntimeHistoryEventDTO history = new RuntimeHistoryEventDTO("v1", "event-2", 2, "ARTIFACT_CREATED",
                Instant.parse("2026-12-01T08:00:00Z"), SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID, payload);

        String frame = RuntimeEventSseEmitterSubscription.historyFrame(history);

        assertFalse(frame.contains("$ref"));
        JSONObject body = data(frame).getJSONObject("payload");
        assertEquals("text", body.getJSONObject("preview").getString("kind"));
        assertEquals("text", body.getJSONObject("view").getJSONObject("preview").getString("kind"));
    }

    @Test
    public void retainedSessionReplaysBacklogDeltasAfterSubscriberLeavesAndRemapsSequence() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));
        CapturingEmitter first = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume old = RuntimeEventSseEmitterSubscription.Resume.open(
                first, registry, run, true);
        old.begin(run, null, true);
        old.close();

        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "第一段");
        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 2, "第二段");

        CapturingEmitter second = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                second, registry, run, true);
        resumed.begin(run, null, true);

        List<JSONObject> events = second.events();
        assertEquals(3, events.size());
        assertEquals("event-1", events.get(0).getString("eventId"));
        assertEquals(1, events.get(0).getIntValue("sequence"));
        assertEquals("LLM_STREAM_DELTA", events.get(1).getString("eventType"));
        assertEquals(2, events.get(1).getIntValue("sequence"));
        assertEquals(1, events.get(1).getJSONObject("payload").getIntValue("chunkIndex"));
        assertEquals("第一段", events.get(1).getJSONObject("payload").getString("text"));
        assertEquals(2, events.get(2).getJSONObject("payload").getIntValue("chunkIndex"));
        assertFalse(second.hasCompleted());

        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 3, "第三段");
        List<JSONObject> live = second.events();
        assertEquals(4, live.size());
        assertEquals(4, live.get(3).getIntValue("sequence"));
        assertEquals(3, live.get(3).getJSONObject("payload").getIntValue("chunkIndex"));
        resumed.close();
    }

    @Test
    public void retainedBacklogDedupesPersistedFactsAndKeepsLiveOnlyFrames() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));
        registry.subscribe(scope(), event -> { }).close();

        publish(registry, RuntimeEventType.LLM_RESPONSE,
                new LlmResponsePayload("llm-1", 1, "model", "chat", "persisted text"));
        publishDelta(registry, "llm-2", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "live delta");
        publish(registry, RuntimeEventType.TOOL_STARTED,
                new ToolStartedPayload("tool-9", "call-9", "llm-2", 2, "web_search", "RUNNING", "PERSISTED", "{}"));

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, null, true);

        List<JSONObject> events = emitter.events();
        assertEquals(3, events.size());
        assertEquals("event-1", events.get(0).getString("eventId"));
        assertEquals("LLM_STREAM_DELTA", events.get(1).getString("eventType"));
        assertEquals("TOOL_STARTED", events.get(2).getString("eventType"));
        assertEquals(2, events.get(1).getIntValue("sequence"));
        assertEquals(3, events.get(2).getIntValue("sequence"));
        resumed.close();
    }

    @Test
    public void terminalEventInRetainedBacklogIsForwardedThenCloses() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of());
        registry.subscribe(scope(), event -> { }).close();
        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "tail");
        publish(registry, RuntimeEventType.RUN_COMPLETED,
                new RunCompletedPayload("COMPLETED", "done", List.of(), null));

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, null, true);

        List<JSONObject> events = emitter.events();
        assertEquals(2, events.size());
        assertEquals("LLM_STREAM_DELTA", events.get(0).getString("eventType"));
        assertEquals("RUN_COMPLETED", events.get(1).getString("eventType"));
        assertEquals(2, events.get(1).getIntValue("sequence"));
        assertTrue(emitter.hasCompleted());

        publishDelta(registry, "llm-late", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "late");
        assertEquals(2, emitter.events().size());
    }

    @Test
    public void lateAbortOfOldConnectionDoesNotAffectNewStream() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of());
        CapturingEmitter first = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume old = RuntimeEventSseEmitterSubscription.Resume.open(
                first, registry, run, true);
        old.begin(run, null, true);
        old.close();

        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "one");

        CapturingEmitter second = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                second, registry, run, true);
        resumed.begin(run, null, true);
        assertEquals(1, second.events().size());

        old.close();
        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 2, "two");

        List<JSONObject> events = second.events();
        assertEquals(2, events.size());
        assertEquals(2, events.get(1).getIntValue("sequence"));
        assertEquals(2, events.get(1).getJSONObject("payload").getIntValue("chunkIndex"));
        resumed.close();
    }

    @Test
    public void lastEventIdPointingIntoBacklogSkipsAlreadySeenLiveFrames() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));
        registry.subscribe(scope(), event -> { }).close();
        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "one");
        RuntimeEventLiveAttachment snapshot = registry.attach(scope(), event -> { }, true).orElseThrow();
        String seenEventId = snapshot.backlog().get(snapshot.backlog().size() - 1).getEventId();
        snapshot.subscription().close();
        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 2, "two");

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, seenEventId, true);

        List<JSONObject> events = emitter.events();
        assertEquals(2, events.size());
        assertEquals("event-1", events.get(0).getString("eventId"));
        assertEquals(2, events.get(1).getJSONObject("payload").getIntValue("chunkIndex"));
        assertEquals(2, events.get(1).getIntValue("sequence"));
        resumed.close();
    }

    @Test
    public void replayCursorSkipsPersistedFactsAlreadyPresentInBacklog() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(
                llmEvent("event-1", 1, "llm-1"),
                llmEvent("event-2", 2, "llm-2")));
        registry.subscribe(scope(), event -> { }).close();
        // backlog 中同时存在游标之前与之后的持久化 live 副本，以及 live-only delta。
        publish(registry, RuntimeEventType.LLM_RESPONSE,
                new LlmResponsePayload("llm-1", 1, "model", "chat", "before cursor"));
        publish(registry, RuntimeEventType.LLM_RESPONSE,
                new LlmResponsePayload("llm-2", 2, "model", "chat", "after cursor"));
        publishDelta(registry, "llm-3", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "live only");

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, "event-1", true);

        List<JSONObject> events = emitter.events();
        assertEquals(2, events.size());
        assertEquals("event-2", events.get(0).getString("eventId"));
        assertEquals("LLM_STREAM_DELTA", events.get(1).getString("eventType"));
        assertEquals(3, events.get(1).getIntValue("sequence"));
        long llmResponses = events.stream()
                .filter(event -> "LLM_RESPONSE".equals(event.getString("eventType"))).count();
        assertEquals("已持久化的 live 副本不得重发", 1L, llmResponses);
        resumed.close();
    }

    @Test
    public void newFramesStartAfterMaxReplaySequenceWhenCursorIsLastEvent() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(
                llmEvent("event-1", 1, "llm-1"),
                llmEvent("event-2", 2, "llm-2"),
                llmEvent("event-3", 3, "llm-3")));
        registry.subscribe(scope(), event -> { }).close();
        publishDelta(registry, "llm-4", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "new frame");

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, "event-3", true);

        List<JSONObject> events = emitter.events();
        assertEquals(1, events.size());
        assertEquals("LLM_STREAM_DELTA", events.get(0).getString("eventType"));
        assertEquals("首帧必须接 replay 最大 sequence + 1", 4, events.get(0).getIntValue("sequence"));
        resumed.close();
    }

    @Test
    public void prefixAndNewFramesContinueFromReplayMaxSequence() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(
                llmEvent("event-1", 1, "llm-1"),
                llmEvent("event-2", 2, "llm-2")));
        registry.subscribe(scope(), event -> { }).close();
        publishDelta(registry, "llm-3", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "new frame");

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, "event-1", true);

        List<JSONObject> events = emitter.events();
        assertEquals(2, events.size());
        assertEquals("event-2", events.get(0).getString("eventId"));
        assertEquals(2, events.get(0).getIntValue("sequence"));
        assertEquals("LLM_STREAM_DELTA", events.get(1).getString("eventType"));
        assertEquals(3, events.get(1).getIntValue("sequence"));
        resumed.close();
    }

    @Test
    public void replayCursorSkipsNoFactKeyBacklogBeforeCursor() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));
        registry.subscribe(scope(), event -> { }).close();
        publish(registry, RuntimeEventType.RUN_STATUS, new RunStatusPayload(
                "RUNNING", "before cursor"));
        publish(registry, RuntimeEventType.LLM_RESPONSE,
                new LlmResponsePayload("llm-1", 1, "model", "chat", "persisted"));
        publish(registry, RuntimeEventType.RUN_STATUS, new RunStatusPayload(
                "RUNNING", "after cursor"));
        publishDelta(registry, "llm-2", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "live only");

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, "event-1", true);

        List<JSONObject> events = emitter.events();
        assertEquals(2, events.size());
        assertEquals("RUN_STATUS", events.get(0).getString("eventType"));
        assertEquals("after cursor", events.get(0).getJSONObject("payload").getString("message"));
        assertEquals("LLM_STREAM_DELTA", events.get(1).getString("eventType"));
        assertEquals(2, events.get(0).getIntValue("sequence"));
        assertEquals(3, events.get(1).getIntValue("sequence"));
        resumed.close();
    }

    @Test
    public void replayCursorSkipsPersistedToolResultButKeepsNewTool() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        ToolResultPayload persistedTool = new ToolResultPayload("tool-1", "call-1", "llm-1", 1,
                "web_search", "SUCCESS", "PERSISTED", "search", "observation", null, null, List.of());
        RuntimeRunReplayDTO run = run("RUNNING", List.of(
                historyEvent("event-1", 1, RuntimeEventType.TOOL_RESULT, persistedTool)));
        registry.subscribe(scope(), event -> { }).close();
        publish(registry, RuntimeEventType.TOOL_RESULT, persistedTool);
        publish(registry, RuntimeEventType.TOOL_STARTED,
                new ToolStartedPayload("tool-2", "call-2", "llm-1", 2, "workspace_read", "RUNNING",
                        "PERSISTED", "{}"));

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, "event-1", true);

        List<JSONObject> events = emitter.events();
        assertEquals(1, events.size());
        assertEquals("TOOL_STARTED", events.get(0).getString("eventType"));
        assertEquals("tool-2", events.get(0).getJSONObject("payload").getString("toolInvocationId"));
        resumed.close();
    }

    @Test
    public void deltaWhosePersistedFinalChannelAlreadyReplayedIsSkipped() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));
        registry.subscribe(scope(), event -> { }).close();
        publishDelta(registry, "llm-1", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "stale delta");

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, null, true);

        List<JSONObject> events = emitter.events();
        assertEquals(1, events.size());
        assertEquals("event-1", events.get(0).getString("eventId"));
        resumed.close();
    }

    @Test
    public void sessionFollowLiveFramesUseSessionSeqWhileReplayPrefixKeepsEventId() {
        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));

        RuntimeEventSseEmitterSubscription.Resume stream = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true, true);
        stream.begin(run, null, true);
        publish(registry, RuntimeEventType.LLM_RESPONSE,
                new LlmResponsePayload("llm-2", 2, "model", "chat", "next"));

        List<String> ids = emitter.ids();
        assertEquals(2, ids.size());
        assertEquals("persisted replay 前缀必须保持 eventId", "event-1", ids.get(0));
        assertEquals("会话跟随 live 帧必须使用会话 seq", "1", ids.get(1));
        stream.close();
    }

    @Test
    public void numericCursorSkipsBacklogFramesAtOrBelowCursorButKeepsReplayPrefix() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));
        registry.subscribe(scope(), event -> { }).close();
        for (int chunk = 1; chunk <= 3; chunk++) {
            publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, chunk, "chunk-" + chunk);
        }

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume stream = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true, true);
        stream.begin(run, "2", true);

        List<JSONObject> events = emitter.events();
        List<String> ids = emitter.ids();
        assertEquals("durable replay 前缀不得因数字游标丢失", 2, events.size());
        assertEquals("event-1", ids.get(0));
        assertEquals("3", ids.get(1));
        assertEquals(3, events.get(1).getJSONObject("payload").getIntValue("chunkIndex"));
        stream.close();
    }

    @Test
    public void overflowingNumericCursorSkipsBacklogWithoutErrorAndKeepsReplayPrefix() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));
        registry.subscribe(scope(), event -> { }).close();
        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "chunk-1");

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume stream = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true, true);
        stream.begin(run, "999999999999999999999", true);

        assertEquals(1, emitter.events().size());
        assertEquals("event-1", emitter.ids().get(0));
        stream.close();
    }

    @Test
    public void perRunLiveFramesStillUseEventId() {
        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));

        RuntimeEventSseEmitterSubscription.Resume stream = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        stream.begin(run, "event-1", true);
        publish(registry, RuntimeEventType.LLM_RESPONSE,
                new LlmResponsePayload("llm-2", 2, "model", "chat", "next"));

        List<String> ids = emitter.ids();
        assertEquals(1, ids.size());
        String liveEventId = emitter.events().get(0).getString("eventId");
        assertEquals("per-run 端点 live id 必须保持 eventId", liveEventId, ids.get(0));
        stream.close();
    }

    @Test
    public void sessionFollowIdsIncreaseAcrossConsecutiveRuns() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();

        CapturingEmitter first = new CapturingEmitter();
        RuntimeRunReplayDTO firstRun = run("run-1", "RUNNING", List.of());
        RuntimeEventSseEmitterSubscription.Resume firstStream = RuntimeEventSseEmitterSubscription.Resume.open(
                first, registry, firstRun, true, true);
        firstStream.begin(firstRun, null, true);
        publish(registry, new RuntimeEventScope(SESSION_ID, "run-1", REQUEST_ID, AGENT_ID),
                RuntimeEventType.RUN_STATUS, new RunStatusPayload("RUNNING", "run-1"));
        firstStream.close();

        CapturingEmitter second = new CapturingEmitter();
        RuntimeRunReplayDTO secondRun = run("run-2", "RUNNING", List.of());
        RuntimeEventSseEmitterSubscription.Resume secondStream = RuntimeEventSseEmitterSubscription.Resume.open(
                second, registry, secondRun, true, true);
        secondStream.begin(secondRun, null, true);
        publish(registry, new RuntimeEventScope(SESSION_ID, "run-2", REQUEST_ID, AGENT_ID),
                RuntimeEventType.RUN_STATUS, new RunStatusPayload("RUNNING", "run-2"));

        assertEquals("1", first.ids().get(0));
        assertEquals("同会话跨 Run follow id 必须严格递增", "2", second.ids().get(0));
        secondStream.close();
    }

    // T-20261217-293 D274：live-only cursor 的 sequence 起点必须抬升到 servedCutoff。
    @Test
    public void liveOnlyCursorStartsNextSequenceAfterServedCutoffWithEmptyReplay() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of());
        registry.subscribe(scope(), event -> { }).close();
        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "one");
        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 2, "two");
        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 3, "three");
        RuntimeEventLiveAttachment snapshot = registry.attach(scope(), event -> { }, true).orElseThrow();
        List<RuntimeEvent> backlog = snapshot.backlog();
        String cursorEventId = backlog.get(backlog.size() - 1).getEventId();
        assertEquals(3L, backlog.get(backlog.size() - 1).getSequence());
        snapshot.subscription().close();
        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 4, "four");

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, cursorEventId, true);

        List<JSONObject> events = emitter.events();
        assertEquals(1, events.size());
        assertEquals(4, events.get(0).getJSONObject("payload").getIntValue("chunkIndex"));
        assertEquals("live-only cursor 后新帧必须从 servedCutoff+1 开始", 4,
                events.get(0).getIntValue("sequence"));
        resumed.close();
    }

    @Test
    public void liveOnlyCursorWithSmallerReplayStartsAfterServedCutoff() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));
        registry.subscribe(scope(), event -> { }).close();
        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "one");
        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 2, "two");
        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 3, "three");
        RuntimeEventLiveAttachment snapshot = registry.attach(scope(), event -> { }, true).orElseThrow();
        List<RuntimeEvent> backlog = snapshot.backlog();
        String cursorEventId = backlog.get(backlog.size() - 1).getEventId();
        snapshot.subscription().close();
        publishDelta(registry, "llm-live", LlmStreamDeltaPayload.CHANNEL_CONTENT, 4, "four");

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, cursorEventId, true);

        List<JSONObject> events = emitter.events();
        assertEquals(2, events.size());
        assertEquals("event-1", events.get(0).getString("eventId"));
        assertEquals(1, events.get(0).getIntValue("sequence"));
        assertEquals(4, events.get(1).getJSONObject("payload").getIntValue("chunkIndex"));
        assertEquals("max(replayMax, servedCutoff)+1 必须为 4", 4, events.get(1).getIntValue("sequence"));
        resumed.close();
    }

    // T-20261217-293 D275：无 factKey replay cursor 的 backlog 过滤。
    @Test
    public void replayCursorWithoutFactKeySkipsMatchingBacklogByOccurredAt() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        Instant cursorTime = Instant.parse("2026-12-01T08:00:01Z");
        Instant laterTime = Instant.parse("2026-12-01T08:00:02Z");
        RuntimeRunReplayDTO run = run("RUNNING", List.of(
                historyEvent("history:run:status", 1, RuntimeEventType.RUN_STATUS,
                        new RunStatusPayload("RUNNING", "cursor"), cursorTime)));
        registry.subscribe(scope(), event -> { }).close();
        publishAt(registry, RuntimeEventType.RUN_STATUS,
                new RunStatusPayload("RUNNING", "earlier"), Instant.parse("2026-12-01T08:00:00Z"));
        publishAt(registry, RuntimeEventType.RUN_STATUS,
                new RunStatusPayload("RUNNING", "cursor"), cursorTime);
        publishAt(registry, RuntimeEventType.RUN_STATUS,
                new RunStatusPayload("RUNNING", "after cursor"), laterTime);
        publishDelta(registry, "llm-2", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "live only");

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, "history:run:status", true);

        List<JSONObject> events = emitter.events();
        assertEquals(2, events.size());
        assertEquals("RUN_STATUS", events.get(0).getString("eventType"));
        assertEquals("after cursor", events.get(0).getJSONObject("payload").getString("message"));
        assertEquals("LLM_STREAM_DELTA", events.get(1).getString("eventType"));
        assertEquals(2, events.get(0).getIntValue("sequence"));
        assertEquals(3, events.get(1).getIntValue("sequence"));
        resumed.close();
    }

    @Test
    public void replayCursorWithoutFactKeyKeepsBacklogWhenNoExactBacklogCopy() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        Instant cursorTime = Instant.parse("2026-12-01T08:00:01Z");
        RuntimeRunReplayDTO run = run("RUNNING", List.of(
                historyEvent("history:run:status", 1, RuntimeEventType.RUN_STATUS,
                        new RunStatusPayload("RUNNING", "cursor"), cursorTime)));
        registry.subscribe(scope(), event -> { }).close();
        publishAt(registry, RuntimeEventType.RUN_STATUS,
                new RunStatusPayload("RUNNING", "unmatched live copy"),
                Instant.parse("2026-12-01T08:00:09Z"));
        publishDelta(registry, "llm-2", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "live only");

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, "history:run:status", true);

        List<JSONObject> events = emitter.events();
        assertEquals("无法精确识别覆盖时必须保留全部 backlog，不得丢帧", 2, events.size());
        assertEquals("unmatched live copy", events.get(0).getJSONObject("payload").getString("message"));
        assertEquals("LLM_STREAM_DELTA", events.get(1).getString("eventType"));
        resumed.close();
    }

    @Test
    public void blankCursorKeepsAllBacklogFrames() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of());
        registry.subscribe(scope(), event -> { }).close();
        publish(registry, RuntimeEventType.RUN_STATUS, new RunStatusPayload("RUNNING", "status"));
        publishDelta(registry, "llm-2", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "live only");

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, "   ", true);

        List<JSONObject> events = emitter.events();
        assertEquals(2, events.size());
        assertEquals(1, events.get(0).getIntValue("sequence"));
        assertEquals(2, events.get(1).getIntValue("sequence"));
        resumed.close();
    }

    @Test
    public void liveOnlyNoFactKeyCursorSkipsBacklogByEventId() {
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of());
        registry.subscribe(scope(), event -> { }).close();
        publish(registry, RuntimeEventType.RUN_STATUS, new RunStatusPayload("RUNNING", "before"));
        RuntimeEventLiveAttachment snapshot = registry.attach(scope(), event -> { }, true).orElseThrow();
        String cursorEventId = snapshot.backlog().get(snapshot.backlog().size() - 1).getEventId();
        snapshot.subscription().close();
        publish(registry, RuntimeEventType.RUN_STATUS, new RunStatusPayload("RUNNING", "after"));
        publishDelta(registry, "llm-2", LlmStreamDeltaPayload.CHANNEL_CONTENT, 1, "live only");

        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSseEmitterSubscription.Resume resumed = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        resumed.begin(run, cursorEventId, true);

        List<JSONObject> events = emitter.events();
        assertEquals(2, events.size());
        assertEquals("after", events.get(0).getJSONObject("payload").getString("message"));
        assertEquals(2, events.get(0).getIntValue("sequence"));
        assertEquals("LLM_STREAM_DELTA", events.get(1).getString("eventType"));
        assertEquals(3, events.get(1).getIntValue("sequence"));
        resumed.close();
    }

    private static RuntimeEventScope scope() {
        return new RuntimeEventScope(SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID);
    }

    private static void publishAt(RuntimeEventSessionRegistry registry, RuntimeEventType type,
                                  com.flocier.domain.agent.runtime.event.RuntimeEventPayload payload,
                                  Instant occurredAt) {
        registry.publish(new RuntimeEventDraft(type, occurredAt, SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID, payload));
    }

    private static void publish(RuntimeEventSessionRegistry registry, RuntimeEventScope scope,
                                RuntimeEventType type,
                                com.flocier.domain.agent.runtime.event.RuntimeEventPayload payload) {
        registry.publish(new RuntimeEventDraft(type, Instant.now(), scope.getSessionId(), scope.getRunId(),
                scope.getRequestId(), scope.getAgentId(), payload));
    }

    private static void publishDelta(RuntimeEventSessionRegistry registry, String llmInvocationId,
                                     String channel, int chunkIndex, String text) {
        registry.publish(new RuntimeEventDraft(RuntimeEventType.LLM_STREAM_DELTA, Instant.now(),
                SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID,
                new LlmStreamDeltaPayload(llmInvocationId, 1, channel, chunkIndex, text)));
    }

    private static JSONObject data(String frame) {
        for (String line : frame.split("\n")) {
            if (line.startsWith("data: ")) {
                return JSON.parseObject(line.substring("data: ".length()));
            }
        }
        throw new AssertionError("SSE frame missing data line: " + frame);
    }

    private static void publish(RuntimeEventSessionRegistry registry, RuntimeEventType type,
                                com.flocier.domain.agent.runtime.event.RuntimeEventPayload payload) {
        registry.publish(new RuntimeEventDraft(type, Instant.now(), SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID, payload));
    }

    private static RuntimeRunReplayDTO run(String status, List<RuntimeHistoryEventDTO> events) {
        return run(RUN_ID, status, events);
    }

    private static RuntimeRunReplayDTO run(String runId, String status, List<RuntimeHistoryEventDTO> events) {
        return new RuntimeRunReplayDTO(runId, SESSION_ID, REQUEST_ID, AGENT_ID, "demo task", status,
                Instant.parse("2026-12-01T08:00:00Z"), null, null, null, null, false, false, events);
    }

    private static RuntimeHistoryEventDTO llmEvent(String eventId, long sequence, String llmInvocationId) {
        return historyEvent(eventId, sequence, RuntimeEventType.LLM_RESPONSE,
                new LlmResponsePayload(llmInvocationId, (int) sequence, "demo-model", "chat", "demo text"));
    }

    private static RuntimeHistoryEventDTO historyEvent(String eventId, long sequence, RuntimeEventType type,
                                                       com.flocier.domain.agent.runtime.event.RuntimeEventPayload payload) {
        return historyEvent(eventId, sequence, type, payload, Instant.parse("2026-12-01T08:00:0" + sequence + "Z"));
    }

    private static RuntimeHistoryEventDTO historyEvent(String eventId, long sequence, RuntimeEventType type,
                                                       com.flocier.domain.agent.runtime.event.RuntimeEventPayload payload,
                                                       Instant occurredAt) {
        return new RuntimeHistoryEventDTO("v1", eventId, sequence, type.name(),
                occurredAt, SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID, payload);
    }

    /** 捕获写出的 SSE 帧；complete() 会执行注册的 onCompletion 回调，模拟容器关闭行为。 */
    static final class CapturingEmitter extends ResponseBodyEmitter {
        private final List<String> frames = Collections.synchronizedList(new ArrayList<>());
        private Runnable completion;
        private boolean completed;

        @Override
        public void send(Object object) throws IOException {
            frames.add(String.valueOf(object));
        }

        @Override
        public void send(Object object, MediaType mediaType) throws IOException {
            send(object);
        }

        @Override
        public void onCompletion(Runnable callback) {
            this.completion = callback;
        }

        @Override
        public void onTimeout(Runnable callback) {
        }

        @Override
        public void onError(Consumer<Throwable> callback) {
        }

        @Override
        public void complete() {
            completed = true;
            if (completion != null) completion.run();
        }

        boolean hasCompleted() {
            return completed;
        }

        List<String> rawFrames() {
            synchronized (frames) {
                return List.copyOf(frames);
            }
        }

        List<JSONObject> events() {
            List<JSONObject> events = new ArrayList<>();
            for (String frame : rawFrames()) {
                for (String line : frame.split("\n")) {
                    if (line.startsWith("data: ")) {
                        events.add(JSON.parseObject(line.substring(6)));
                    }
                }
            }
            return events;
        }

        List<String> ids() {
            List<String> ids = new ArrayList<>();
            for (String frame : rawFrames()) {
                if (frame.startsWith("id: ")) {
                    ids.add(frame.substring("id: ".length(), frame.indexOf('\n')));
                }
            }
            return ids;
        }
    }
}
