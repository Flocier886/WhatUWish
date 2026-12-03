package com.flocier.trigger.http;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeHistoryEventDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSessionRegistry;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.runtime.event.ArtifactCreatedPayload;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RunCompletedPayload;
import com.flocier.domain.agent.runtime.event.RunFailedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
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
        return new RuntimeRunReplayDTO(RUN_ID, SESSION_ID, REQUEST_ID, AGENT_ID, "demo task", status,
                Instant.parse("2026-12-01T08:00:00Z"), null, null, null, null, false, false, events);
    }

    private static RuntimeHistoryEventDTO llmEvent(String eventId, long sequence, String llmInvocationId) {
        return historyEvent(eventId, sequence, RuntimeEventType.LLM_RESPONSE,
                new LlmResponsePayload(llmInvocationId, (int) sequence, "demo-model", "chat", "demo text"));
    }

    private static RuntimeHistoryEventDTO historyEvent(String eventId, long sequence, RuntimeEventType type,
                                                       com.flocier.domain.agent.runtime.event.RuntimeEventPayload payload) {
        return new RuntimeHistoryEventDTO("v1", eventId, sequence, type.name(),
                Instant.parse("2026-12-01T08:00:0" + sequence + "Z"), SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID, payload);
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
    }
}
