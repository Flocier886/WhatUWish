package com.flocier.test.trigger;

import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryQueryService;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeHistoryEventDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSessionRegistry;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.RunFailedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.RuntimeEventController;
import com.flocier.trigger.http.support.TraceContext;
import com.flocier.trigger.http.support.TraceIdFilter;
import org.junit.Before;
import org.junit.Test;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * D172：getConversation 走 GET /sessions/{sessionId}；缺失/跨用户会话的 404 必须是统一错误契约
 * （稳定 error.code、retryable/action、traceId 与 X-Trace-Id 头一致），前端不再依赖裸状态码补丁。
 * OM-27：SSE 建立后失败保持 200 / text/event-stream，以终态 RUN_FAILED 事件表达，不写 JSON envelope。
 */
public class RuntimeEventErrorContractControllerTest {

    private static final String SESSION_ID = "sess-sse";
    private static final String RUN_ID = "run-sse";
    private static final String REQUEST_ID = "req-sse";
    private static final String AGENT_ID = "agent-sse";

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
                .addFilters(new TraceIdFilter())
                .build();
    }

    @Test
    public void getConversationMissingSessionReturnsUnified404ContractWithTraceId() throws Exception {
        when(history.findSession(eq("missing-session"), isNull(), isNull(), eq(true), eq(false)))
                .thenReturn(Optional.empty());

        MvcResult result = mockMvc.perform(get("/api/v1/runtime-events/sessions/missing-session")
                        .accept(MediaType.APPLICATION_JSON))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(header().exists(TraceContext.HEADER_NAME))
                .andExpect(jsonPath("$.code").value("404"))
                .andExpect(jsonPath("$.info").value("未找到该会话历史"))
                .andExpect(jsonPath("$.data").isEmpty())
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.error.retryable").value(false))
                .andExpect(jsonPath("$.error.action").value("BACK"))
                .andExpect(jsonPath("$.error.message").value("未找到该会话历史"))
                .andExpect(jsonPath("$.error.traceId").isNotEmpty())
                .andReturn();

        String headerTraceId = result.getResponse().getHeader(TraceContext.HEADER_NAME);
        assertNotNull(headerTraceId);
        Object bodyTraceId = com.jayway.jsonpath.JsonPath.read(
                result.getResponse().getContentAsString(), "$.error.traceId");
        assertEquals(headerTraceId, bodyTraceId);
        verify(history).findSession(eq("missing-session"), isNull(), isNull(), eq(true), eq(false));
    }

    @Test
    public void establishedSseRunFailureKeeps200EventStreamAndDeliversTerminalEvent() throws Exception {
        RuntimeRunReplayDTO run = new RuntimeRunReplayDTO(RUN_ID, SESSION_ID, REQUEST_ID, AGENT_ID,
                "demo task", "RUNNING", Instant.parse("2026-12-17T08:00:00Z"), null, null, null, null,
                true, false, List.of(new RuntimeHistoryEventDTO("v1", "event-1", 1,
                RuntimeEventType.LLM_RESPONSE.name(), Instant.parse("2026-12-17T08:00:01Z"),
                SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID,
                new LlmResponsePayload("llm-1", 1, "model", "chat", "ok"))));
        when(history.findRun(RUN_ID)).thenReturn(Optional.of(run));
        cancellationRegistry.register(RUN_ID);

        MvcResult started = mockMvc.perform(get("/api/v1/runtime-events/runs/" + RUN_ID + "/events")
                        .header("Last-Event-ID", "event-1")
                        .accept(MediaType.TEXT_EVENT_STREAM))
                .andExpect(request().asyncStarted())
                .andReturn();
        assertTrue(eventRegistry.hasLiveSession(RUN_ID));

        eventRegistry.publish(new RuntimeEventDraft(RuntimeEventType.RUN_FAILED,
                Instant.parse("2026-12-17T08:00:02Z"), SESSION_ID, RUN_ID, REQUEST_ID, AGENT_ID,
                new RunFailedPayload("FAILED", "LLM_SERVER_ERROR", "模型服务暂时不可用")));

        MvcResult dispatched = mockMvc.perform(asyncDispatch(started))
                .andExpect(status().isOk())
                .andExpect(header().exists(TraceContext.HEADER_NAME))
                .andReturn();

        assertEquals("text/event-stream;charset=UTF-8", dispatched.getResponse().getContentType());
        String body = dispatched.getResponse().getContentAsString();
        assertFalse("已建立 SSE 不得写 JSON envelope: " + body, body.startsWith("{"));
        assertFalse("已建立 SSE 不得携带统一 error 对象: " + body, body.contains("\"error\":{"));
        assertTrue("流内必须是 SSE 帧", body.contains("event: runtime-event"));
        assertTrue("运行失败必须作为终态 RUN_FAILED 事件下发", body.contains("RUN_FAILED"));
    }
}
