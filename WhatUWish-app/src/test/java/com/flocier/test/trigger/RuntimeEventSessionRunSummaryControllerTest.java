package com.flocier.test.trigger;

import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryQueryService;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunErrorDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunSummaryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionBriefDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionRunsDTO;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.RuntimeEventController;
import org.junit.Before;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.junit.Assert.assertFalse;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** T-20261212-153：GET /sessions/{sessionId}/runs 的 HTTP 契约与 404 语义。 */
public class RuntimeEventSessionRunSummaryControllerTest {

    private RuntimeHistoryQueryService history;
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        history = mock(RuntimeHistoryQueryService.class);
        RuntimeEventController controller = new RuntimeEventController();
        ReflectionTestUtils.setField(controller, "runtimeHistoryQueryService", history);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @Test
    public void runSummariesExposeFrozenFieldsWithoutEvents() throws Exception {
        when(history.findSessionRunSummaries("s-1", 10, "after-1", true)).thenReturn(Optional.of(page()));

        String body = mockMvc.perform(get("/api/v1/runtime-events/sessions/s-1/runs")
                        .param("limit", "10")
                        .param("after", "after-1")
                        .param("includeSuperseded", "true"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.info").value("查询成功"))
                .andExpect(jsonPath("$.data.session.sessionId").value("s-1"))
                .andExpect(jsonPath("$.data.session.title").value("长会话"))
                .andExpect(jsonPath("$.data.session.lastActiveAt").exists())
                .andExpect(jsonPath("$.data.runs[0].runId").value("r-1"))
                .andExpect(jsonPath("$.data.runs[0].sessionId").value("s-1"))
                .andExpect(jsonPath("$.data.runs[0].requestId").value("req-1"))
                .andExpect(jsonPath("$.data.runs[0].agentId").value("react-runtime"))
                .andExpect(jsonPath("$.data.runs[0].task").value("用户问题"))
                .andExpect(jsonPath("$.data.runs[0].status").value("FAILED"))
                .andExpect(jsonPath("$.data.runs[0].startedAt").exists())
                .andExpect(jsonPath("$.data.runs[0].finishedAt").exists())
                .andExpect(jsonPath("$.data.runs[0].summary").value("助手最终回答原文"))
                .andExpect(jsonPath("$.data.runs[0].error.code").value("LLM_ERROR"))
                .andExpect(jsonPath("$.data.runs[0].error.message").value("模型不可用"))
                .andExpect(jsonPath("$.data.runs[0].isSuperseded").value(true))
                .andExpect(jsonPath("$.data.runs[0].supersededByRunId").value("r-2"))
                .andExpect(jsonPath("$.data.nextCursor").value("cursor-2"))
                .andExpect(jsonPath("$.data.hasMore").value(true))
                .andReturn().getResponse().getContentAsString();

        assertFalse(body.contains("\"events\""));
        assertFalse(body.contains("contextUsage"));
        assertFalse(body.contains("tokenSummary"));
        verify(history).findSessionRunSummaries("s-1", 10, "after-1", true);
    }

    @Test
    public void emptySessionReturnsOkWithEmptyRuns() throws Exception {
        when(history.findSessionRunSummaries("s-empty", null, null, false)).thenReturn(Optional.of(
                new RuntimeSessionRunsDTO(new RuntimeSessionBriefDTO("s-empty", "空会话", Instant.EPOCH),
                        List.of(), null, false)));

        mockMvc.perform(get("/api/v1/runtime-events/sessions/s-empty/runs"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.data.runs").isArray())
                .andExpect(jsonPath("$.data.runs").isEmpty())
                .andExpect(jsonPath("$.data.hasMore").value(false));
    }

    @Test
    public void missingOrForeignSessionReturnsNotFound() throws Exception {
        when(history.findSessionRunSummaries("s-hidden", null, null, false)).thenReturn(Optional.empty());

        mockMvc.perform(get("/api/v1/runtime-events/sessions/s-hidden/runs"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("404"))
                .andExpect(jsonPath("$.info").value("未找到该会话历史"));
    }

    private RuntimeSessionRunsDTO page() {
        RuntimeRunSummaryDTO run = new RuntimeRunSummaryDTO("r-1", "s-1", "req-1", "react-runtime", "用户问题",
                "FAILED", Instant.EPOCH, Instant.EPOCH.plusSeconds(60), "助手最终回答原文",
                new RuntimeRunErrorDTO("LLM_ERROR", "模型不可用"), true, "r-2");
        return new RuntimeSessionRunsDTO(new RuntimeSessionBriefDTO("s-1", "长会话", Instant.EPOCH),
                List.of(run), "cursor-2", true);
    }
}
