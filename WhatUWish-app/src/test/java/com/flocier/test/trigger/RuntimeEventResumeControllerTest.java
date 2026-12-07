package com.flocier.test.trigger;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryQueryService;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeHistoryEventDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSessionRegistry;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.RunCompletedPayload;
import com.flocier.domain.agent.runtime.event.RunFailedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.RuntimeEventController;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import org.junit.Before;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 续流端点：归属 404、终态只补发、worker 缺失只补发、活跃 Run 重新挂接实时会话。 */
public class RuntimeEventResumeControllerTest {

    private static final String SESSION_ID = "sess-demo";
    private static final String RUN_ID = "run-demo";
    private static final String REQUEST_ID = "req-demo";
    private static final String AGENT_ID = "agent-demo";

    private RuntimeHistoryQueryService history;
    private RuntimeEventSessionRegistry eventRegistry;
    private RunCancellationRegistry cancellationRegistry;
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        history = mock(RuntimeHistoryQueryService.class);
        eventRegistry = new RuntimeEventSessionRegistry();
        cancellationRegistry = new RunCancellationRegistry();
        RuntimeEventController controller = new RuntimeEventController();
        ReflectionTestUtils.setField(controller, "runtimeHistoryQueryService", history);
        ReflectionTestUtils.setField(controller, "runtimeEventSessionRegistry", eventRegistry);
        ReflectionTestUtils.setField(controller, "runCancellationRegistry", cancellationRegistry);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @Test
    public void unknownOrForeignRunReturns404WithoutLeakingExistence() throws Exception {
        when(history.findRun("missing-run")).thenReturn(Optional.empty());

        mockMvc.perform(get("/api/v1/runtime-events/runs/missing-run/events")
                        .header("Last-Event-ID", "event-1"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"))
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

    @Test
    public void terminalRunReplaysOnlyAfterCursorAndCloses() throws Exception {
        RuntimeRunReplayDTO run = run("COMPLETED", List.of(
                llmEvent("event-1", 1, "llm-1"),
                llmEvent("event-2", 2, "llm-2")));
        when(history.findRun(RUN_ID)).thenReturn(Optional.of(run));

        MvcResult result = mockMvc.perform(get("/api/v1/runtime-events/runs/" + RUN_ID + "/events")
                        .header("Last-Event-ID", "event-1"))
                .andExpect(request().asyncStarted())
                .andReturn();

        MvcResult dispatched = mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andReturn();

        assertEquals("text/event-stream;charset=UTF-8", dispatched.getResponse().getContentType());
        List<JSONObject> events = events(dispatched.getResponse().getContentAsString());
        assertEquals(1, events.size());
        assertEquals("event-2", events.get(0).getString("eventId"));
        assertFalse(eventRegistry.hasLiveSession(RUN_ID));
    }

    @Test
    public void nonTerminalRunWithoutLiveWorkerReplaysOnlyAndCreatesNoSession() throws Exception {
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));
        when(history.findRun(RUN_ID)).thenReturn(Optional.of(run));

        MvcResult result = mockMvc.perform(get("/api/v1/runtime-events/runs/" + RUN_ID + "/events"))
                .andExpect(request().asyncStarted())
                .andReturn();

        MvcResult dispatched = mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andReturn();

        assertEquals(1, events(dispatched.getResponse().getContentAsString()).size());
        assertFalse(eventRegistry.hasLiveSession(RUN_ID));
    }

    @Test
    public void activeRunWithLiveWorkerReattachesSessionAndStreamsLiveEvents() throws Exception {
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));
        when(history.findRun(RUN_ID)).thenReturn(Optional.of(run));
        cancellationRegistry.register(RUN_ID);

        MvcResult result = mockMvc.perform(get("/api/v1/runtime-events/runs/" + RUN_ID + "/events")
                        .header("Last-Event-ID", "event-1"))
                .andExpect(request().asyncStarted())
                .andReturn();
        assertTrue(eventRegistry.hasLiveSession(RUN_ID));

        eventRegistry.publish(new RuntimeEventDraft(RuntimeEventType.RUN_COMPLETED, Instant.now(),
                SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID,
                new RunCompletedPayload("COMPLETED", "done", List.of(), null)));

        MvcResult dispatched = mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andReturn();

        List<JSONObject> events = events(dispatched.getResponse().getContentAsString());
        assertEquals(1, events.size());
        assertEquals("RUN_COMPLETED", events.get(0).getString("eventType"));
        // P1-2：replay 已有 event-1 sequence=1，续接的新帧必须从 2 开始。
        assertEquals(2, events.get(0).getIntValue("sequence"));
    }

    @Test
    public void liveFramesCarryPersistedRunIdentity() throws Exception {
        RuntimeRunReplayDTO run = run("RUNNING", List.of(llmEvent("event-1", 1, "llm-1")));
        when(history.findRun(RUN_ID)).thenReturn(Optional.of(run));
        cancellationRegistry.register(RUN_ID);

        MvcResult result = mockMvc.perform(get("/api/v1/runtime-events/runs/" + RUN_ID + "/events"))
                .andExpect(request().asyncStarted())
                .andReturn();

        eventRegistry.publish(new RuntimeEventDraft(RuntimeEventType.RUN_FAILED, Instant.now(),
                SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID,
                new RunFailedPayload("FAILED", "DEMO", "demo failure")));

        MvcResult dispatched = mockMvc.perform(asyncDispatch(result)).andReturn();
        List<JSONObject> events = events(dispatched.getResponse().getContentAsString());
        assertEquals(2, events.size());
        for (JSONObject event : events) {
            assertEquals(REQUEST_ID, event.getString("requestId"));
            assertEquals(AGENT_ID, event.getString("agentId"));
            assertEquals(SESSION_ID, event.getString("sessionId"));
            assertEquals(RUN_ID, event.getString("runId"));
        }
    }

    private static RuntimeRunReplayDTO run(String status, List<RuntimeHistoryEventDTO> events) {
        return new RuntimeRunReplayDTO(RUN_ID, SESSION_ID, REQUEST_ID, AGENT_ID, "demo task", status,
                Instant.parse("2026-12-01T08:00:00Z"), null, null, null, null, true, false, events);
    }

    private static RuntimeHistoryEventDTO llmEvent(String eventId, long sequence, String llmInvocationId) {
        return new RuntimeHistoryEventDTO("v1", eventId, sequence, RuntimeEventType.LLM_RESPONSE.name(),
                Instant.parse("2026-12-01T08:00:0" + sequence + "Z"), SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID,
                new LlmResponsePayload(llmInvocationId, (int) sequence, "demo-model", "chat", "demo text"));
    }

    private static List<JSONObject> events(String content) {
        List<JSONObject> events = new ArrayList<>();
        for (String frame : content.split("\n\n")) {
            for (String line : frame.split("\n")) {
                if (line.startsWith("data: ")) events.add(JSON.parseObject(line.substring(6)));
            }
        }
        return events;
    }
}
