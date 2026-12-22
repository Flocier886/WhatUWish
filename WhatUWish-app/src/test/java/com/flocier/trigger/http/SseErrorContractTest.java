package com.flocier.trigger.http;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeHistoryEventDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSessionRegistry;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.RunFailedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import org.junit.Test;
import org.springframework.http.MediaType;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

import java.io.IOException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.function.Consumer;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * SSE 建立后的错误边界：不能再写 HTTP JSON error envelope；运行失败必须作为
 * 终态 RUN_FAILED 事件在流内表达并关闭连接，状态保持 200 / text/event-stream。
 */
public class SseErrorContractTest {

    private static final String SESSION_ID = "sess-sse";
    private static final String RUN_ID = "run-sse";
    private static final String REQUEST_ID = "req-sse";
    private static final String AGENT_ID = "agent-sse";

    @Test
    public void establishedStreamEmitsRunFailedTerminalEventAndClosesWithoutJsonEnvelope() {
        CapturingEmitter emitter = new CapturingEmitter();
        RuntimeEventSessionRegistry registry = new RuntimeEventSessionRegistry();
        RuntimeRunReplayDTO run = run("RUNNING", List.of(
                new RuntimeHistoryEventDTO("v1", "event-1", 1, RuntimeEventType.LLM_RESPONSE.name(),
                        Instant.parse("2026-12-17T08:00:01Z"), SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID,
                        new LlmResponsePayload("llm-1", 1, "model", "chat", "ok"))));

        RuntimeEventSseEmitterSubscription.Resume stream = RuntimeEventSseEmitterSubscription.Resume.open(
                emitter, registry, run, true);
        stream.begin(run, null, true);
        assertEquals("建立阶段只补发已持久化前缀", 1, emitter.events().size());

        registry.publish(new RuntimeEventDraft(RuntimeEventType.RUN_FAILED, Instant.parse("2026-12-17T08:00:02Z"),
                SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID,
                new RunFailedPayload("FAILED", "LLM_SERVER_ERROR", "模型服务暂时不可用")));

        List<JSONObject> events = emitter.events();
        assertEquals(2, events.size());
        JSONObject terminal = events.get(1);
        assertEquals("RUN_FAILED", terminal.getString("eventType"));
        assertEquals(2, terminal.getIntValue("sequence"));
        assertEquals("LLM_SERVER_ERROR", terminal.getJSONObject("payload").getString("errorCode"));
        assertTrue("终态事件后应关闭连接", emitter.hasCompleted());

        List<String> rawFrames = emitter.rawFrames();
        for (String frame : rawFrames) {
            assertTrue("流内帧必须是 SSE 帧而不是 JSON envelope: " + frame,
                    frame.startsWith("id: ") && frame.contains("event: runtime-event")
                            && frame.contains("data: "));
        }
        String all = String.join("", rawFrames);
        assertFalse("已建立 SSE 不得追加统一 HTTP error 对象: " + all, all.contains("\"error\":{"));

        // 终态之后的迟到事件不再发送。
        registry.publish(new RuntimeEventDraft(RuntimeEventType.LLM_RESPONSE, Instant.parse("2026-12-17T08:00:03Z"),
                SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID,
                new LlmResponsePayload("llm-late", 2, "model", "chat", "late")));
        assertEquals(2, emitter.events().size());
    }

    private static RuntimeRunReplayDTO run(String status, List<RuntimeHistoryEventDTO> events) {
        return new RuntimeRunReplayDTO(RUN_ID, SESSION_ID, REQUEST_ID, AGENT_ID, "demo task", status,
                Instant.parse("2026-12-17T08:00:00Z"), null, null, null, null, true, false, events);
    }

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
