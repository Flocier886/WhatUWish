package com.flocier.test.trigger;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.runtimeevent.follow.SessionFollowApplicationService;
import com.flocier.application.agent.runtimeevent.follow.SessionFollowTarget;
import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryQueryService;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeHistoryEventDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSessionRegistry;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.RunCompletedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.RuntimeEventController;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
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
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 会话级跟随流：SSE content-type、X-Run-Id、活跃续流、无活跃回放关闭、跨 Run 不混流、404。 */
public class RuntimeEventSessionFollowControllerTest {

    private static final String SESSION_ID = "sess-demo";
    private static final String ACTIVE_RUN_ID = "run-active";
    private static final String OLD_RUN_ID = "run-old";
    private static final String REQUEST_ID = "req-demo";
    private static final String AGENT_ID = "agent-demo";

    private SessionFollowApplicationService follow;
    private RuntimeHistoryQueryService history;
    private RuntimeEventSessionRegistry eventRegistry;
    private RunCancellationRegistry cancellationRegistry;
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        follow = mock(SessionFollowApplicationService.class);
        history = mock(RuntimeHistoryQueryService.class);
        eventRegistry = new RuntimeEventSessionRegistry();
        cancellationRegistry = new RunCancellationRegistry();
        RuntimeEventController controller = new RuntimeEventController();
        ReflectionTestUtils.setField(controller, "sessionFollowApplicationService", follow);
        ReflectionTestUtils.setField(controller, "runtimeHistoryQueryService", history);
        ReflectionTestUtils.setField(controller, "runtimeEventSessionRegistry", eventRegistry);
        ReflectionTestUtils.setField(controller, "runCancellationRegistry", cancellationRegistry);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @Test
    public void noActiveRunReplaysLatestRunAfterCursorThenCloses() throws Exception {
        RuntimeRunReplayDTO latest = run(OLD_RUN_ID, "COMPLETED", List.of(
                llmEvent(OLD_RUN_ID, 1),
                terminalEvent(OLD_RUN_ID, 2)));
        when(follow.resolve(eq(SESSION_ID), any())).thenReturn(new SessionFollowTarget(latest, false));

        MvcResult result = mockMvc.perform(get("/api/v1/runtime-events/sessions/" + SESSION_ID + "/events"))
                .andExpect(request().asyncStarted())
                .andReturn();

        MvcResult dispatched = mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Run-Id", OLD_RUN_ID))
                .andReturn();

        assertEquals("text/event-stream;charset=UTF-8", dispatched.getResponse().getContentType());
        List<JSONObject> events = events(dispatched.getResponse().getContentAsString());
        assertEquals(2, events.size());
        assertEquals("history:" + OLD_RUN_ID + ":event-1", events.get(0).getString("eventId"));
        assertEquals("RUN_COMPLETED", events.get(1).getString("eventType"));
        assertFalse("无活跃 Run 不得挂起连接", eventRegistry.hasLiveSession(OLD_RUN_ID));
    }

    @Test
    public void activeRunReattachesAndContinuesAfterCursorWithXRunId() throws Exception {
        String cursor = "history:" + ACTIVE_RUN_ID + ":event-1";
        RuntimeRunReplayDTO active = run(ACTIVE_RUN_ID, "RUNNING", List.of(llmEvent(ACTIVE_RUN_ID, 1)));
        when(follow.resolve(eq(SESSION_ID), eq(cursor))).thenReturn(new SessionFollowTarget(active, true));
        when(history.findRun(ACTIVE_RUN_ID)).thenReturn(Optional.of(active));
        cancellationRegistry.register(ACTIVE_RUN_ID, SESSION_ID);

        MvcResult result = mockMvc.perform(get("/api/v1/runtime-events/sessions/" + SESSION_ID + "/events")
                        .header("Last-Event-ID", cursor))
                .andExpect(request().asyncStarted())
                .andReturn();
        assertTrue(eventRegistry.hasLiveSession(ACTIVE_RUN_ID));

        eventRegistry.publish(new RuntimeEventDraft(RuntimeEventType.RUN_COMPLETED, Instant.now(),
                SESSION_ID, ACTIVE_RUN_ID, REQUEST_ID, AGENT_ID,
                new RunCompletedPayload("COMPLETED", "done", List.of(), null)));

        MvcResult dispatched = mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Run-Id", ACTIVE_RUN_ID))
                .andReturn();

        assertEquals("text/event-stream;charset=UTF-8", dispatched.getResponse().getContentType());
        List<JSONObject> events = events(dispatched.getResponse().getContentAsString());
        assertEquals("游标 event-1 之后只应收到实时补发", 1, events.size());
        assertEquals("RUN_COMPLETED", events.get(0).getString("eventType"));
        assertEquals(2, events.get(0).getIntValue("sequence"));
        verify(follow).resolve(SESSION_ID, cursor);
    }

    @Test
    public void runningRunWithoutActiveWorkerReplaysPersistedEventsAndCloses() throws Exception {
        // 进程重启遗留的 RUNNING Run：没有活跃 worker，不得挂起连接。
        RuntimeRunReplayDTO orphan = run(OLD_RUN_ID, "RUNNING", List.of(llmEvent(OLD_RUN_ID, 1)));
        when(follow.resolve(eq(SESSION_ID), any())).thenReturn(new SessionFollowTarget(orphan, false));

        MvcResult result = mockMvc.perform(get("/api/v1/runtime-events/sessions/" + SESSION_ID + "/events"))
                .andExpect(request().asyncStarted())
                .andReturn();
        MvcResult dispatched = mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Run-Id", OLD_RUN_ID))
                .andReturn();

        List<JSONObject> events = events(dispatched.getResponse().getContentAsString());
        assertEquals(1, events.size());
        assertFalse(eventRegistry.hasLiveSession(OLD_RUN_ID));
    }

    @Test
    public void lastEventIdQueryTakesPrecedenceOverHeader() throws Exception {
        String queryCursor = "history:" + OLD_RUN_ID + ":event-1";
        RuntimeRunReplayDTO old = run(OLD_RUN_ID, "COMPLETED", List.of(llmEvent(OLD_RUN_ID, 1)));
        when(follow.resolve(eq(SESSION_ID), eq(queryCursor))).thenReturn(new SessionFollowTarget(old, false));

        MvcResult result = mockMvc.perform(get("/api/v1/runtime-events/sessions/" + SESSION_ID + "/events")
                        .param("lastEventId", queryCursor)
                        .header("Last-Event-ID", "history:" + OLD_RUN_ID + ":ignored"))
                .andExpect(request().asyncStarted())
                .andReturn();
        mockMvc.perform(asyncDispatch(result)).andExpect(status().isOk());

        verify(follow).resolve(SESSION_ID, queryCursor);
    }

    @Test
    public void cursorFromOtherRunStreamsOnlyThatRun() throws Exception {
        String cursor = "history:" + OLD_RUN_ID + ":event-1";
        RuntimeRunReplayDTO old = run(OLD_RUN_ID, "COMPLETED", List.of(
                llmEvent(OLD_RUN_ID, 1),
                terminalEvent(OLD_RUN_ID, 2)));
        when(follow.resolve(eq(SESSION_ID), eq(cursor))).thenReturn(new SessionFollowTarget(old, false));
        // 会话里同时存在活跃 Run；跟随旧 Run 时绝不能把它的实时/回放事件混进来。
        cancellationRegistry.register(ACTIVE_RUN_ID, SESSION_ID);

        MvcResult result = mockMvc.perform(get("/api/v1/runtime-events/sessions/" + SESSION_ID + "/events")
                        .header("Last-Event-ID", cursor))
                .andExpect(request().asyncStarted())
                .andReturn();
        MvcResult dispatched = mockMvc.perform(asyncDispatch(result))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Run-Id", OLD_RUN_ID))
                .andReturn();

        List<JSONObject> events = events(dispatched.getResponse().getContentAsString());
        assertEquals(1, events.size());
        assertEquals(OLD_RUN_ID, events.get(0).getString("runId"));
        assertEquals("RUN_COMPLETED", events.get(0).getString("eventType"));
    }

    @Test
    public void crossUserOrMissingSessionReturns404WithoutSseHeaders() throws Exception {
        when(follow.resolve(eq(SESSION_ID), any())).thenThrow(
                new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "会话不存在或已被删除"));

        mockMvc.perform(get("/api/v1/runtime-events/sessions/" + SESSION_ID + "/events"))
                .andExpect(status().isNotFound())
                .andExpect(header().doesNotExist("X-Run-Id"))
                .andExpect(jsonPath("$.code").value("RESOURCE_NOT_FOUND"))
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

    private static RuntimeRunReplayDTO run(String runId, String status, List<RuntimeHistoryEventDTO> events) {
        return new RuntimeRunReplayDTO(runId, SESSION_ID, REQUEST_ID, AGENT_ID, "demo task", status,
                Instant.parse("2026-12-01T08:00:00Z"), null, null, null, null, true, false, events);
    }

    private static RuntimeHistoryEventDTO llmEvent(String runId, long sequence) {
        return new RuntimeHistoryEventDTO("v1", "history:" + runId + ":event-" + sequence, sequence,
                RuntimeEventType.LLM_RESPONSE.name(), Instant.parse("2026-12-01T08:00:0" + sequence + "Z"),
                SESSION_ID, runId, REQUEST_ID, AGENT_ID,
                new LlmResponsePayload("llm-" + sequence, (int) sequence, "demo-model", "chat", "demo text"));
    }

    private static RuntimeHistoryEventDTO terminalEvent(String runId, long sequence) {
        return new RuntimeHistoryEventDTO("v1", "history:" + runId + ":completed", sequence,
                RuntimeEventType.RUN_COMPLETED.name(), Instant.parse("2026-12-01T08:00:0" + sequence + "Z"),
                SESSION_ID, runId, REQUEST_ID, AGENT_ID,
                new RunCompletedPayload("COMPLETED", "done", List.of(), null));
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
