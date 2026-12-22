package com.flocier.test.trigger;

import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryQueryService;
import com.flocier.application.agent.runtimeevent.history.SessionLifecycleService;
import com.flocier.application.agent.runtimeevent.history.dto.DeleteSessionResultDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionPageDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionSummaryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.SessionUpdateCommand;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.RuntimeEventController;
import org.junit.Before;
import org.junit.Test;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Instant;
import java.util.List;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** RuntimeEventController 的会话生命周期入口：开关关闭 503、开启后的 PATCH/DELETE 与列表参数。 */
public class RuntimeEventSessionLifecycleControllerTest {

    private SessionLifecycleService lifecycle;
    private RuntimeHistoryQueryService history;
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        lifecycle = mock(SessionLifecycleService.class);
        history = mock(RuntimeHistoryQueryService.class);
        RuntimeEventController controller = new RuntimeEventController();
        ReflectionTestUtils.setField(controller, "sessionLifecycleService", lifecycle);
        ReflectionTestUtils.setField(controller, "runtimeHistoryQueryService", history);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @Test
    public void patchAndDeleteReturn503WithFeatureCodeWhenLifecycleDisabled() throws Exception {
        when(lifecycle.isEnabled()).thenReturn(false);

        mockMvc.perform(patch("/api/v1/runtime-events/sessions/s-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"新标题\"}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(header().exists("X-Trace-Id"))
                .andExpect(jsonPath("$.code").value("503"))
                .andExpect(jsonPath("$.error.code").value("FEATURE_UNAVAILABLE"))
                .andExpect(jsonPath("$.info").value("会话管理尚未启用"));

        mockMvc.perform(delete("/api/v1/runtime-events/sessions/s-1"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error.code").value("FEATURE_UNAVAILABLE"));

        verify(lifecycle, never()).update(eq("s-1"), org.mockito.ArgumentMatchers.any());
        verify(lifecycle, never()).delete(eq("s-1"));
    }

    @Test
    public void patchReturnsUpdatedSummaryWhenEnabled() throws Exception {
        when(lifecycle.isEnabled()).thenReturn(true);
        when(lifecycle.update("s-1", new SessionUpdateCommand("新标题", true, null)))
                .thenReturn(summary("s-1", "新标题", true, false));

        mockMvc.perform(patch("/api/v1/runtime-events/sessions/s-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"新标题\",\"pinned\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.data.sessionId").value("s-1"))
                .andExpect(jsonPath("$.data.title").value("新标题"))
                .andExpect(jsonPath("$.data.pinned").value(true))
                .andExpect(jsonPath("$.data.archived").value(false));

        verify(lifecycle).update("s-1", new SessionUpdateCommand("新标题", true, null));
    }

    @Test
    public void patchWithEmptyBodyForwardsAllNullFields() throws Exception {
        when(lifecycle.isEnabled()).thenReturn(true);
        when(lifecycle.update("s-1", new SessionUpdateCommand(null, null, null)))
                .thenReturn(summary("s-1", "旧标题", false, false));

        mockMvc.perform(patch("/api/v1/runtime-events/sessions/s-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"));

        verify(lifecycle).update("s-1", new SessionUpdateCommand(null, null, null));
    }

    @Test
    public void deleteReturnsCountsWhenEnabled() throws Exception {
        when(lifecycle.isEnabled()).thenReturn(true);
        when(lifecycle.delete("s-1")).thenReturn(new DeleteSessionResultDTO("s-1", true, 2, 1, 3));

        mockMvc.perform(delete("/api/v1/runtime-events/sessions/s-1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.data.sessionId").value("s-1"))
                .andExpect(jsonPath("$.data.deleted").value(true))
                .andExpect(jsonPath("$.data.runCount").value(2))
                .andExpect(jsonPath("$.data.fileCount").value(1))
                .andExpect(jsonPath("$.data.artifactCount").value(3));
    }

    @Test
    public void listForwardsSearchArchivedAndLimitAndExposesCapabilities() throws Exception {
        when(history.listSessions(10, "cursor-1", "报告", true))
                .thenReturn(new RuntimeSessionPageDTO(List.of(summary("s-1", "报告", true, true)),
                        null, false, new RuntimeSessionPageDTO.Capabilities(true)));

        mockMvc.perform(get("/api/v1/runtime-events/sessions")
                        .param("limit", "10")
                        .param("after", "cursor-1")
                        .param("q", "报告")
                        .param("archived", "true"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.data.sessions[0].sessionId").value("s-1"))
                .andExpect(jsonPath("$.data.capabilities.sessionLifecycle").value(true));
    }

    @Test
    public void listDefaultsArchivedToFalseAndPassesNullSearch() throws Exception {
        when(history.listSessions(null, null, null, false))
                .thenReturn(new RuntimeSessionPageDTO(List.of(), null, false));

        mockMvc.perform(get("/api/v1/runtime-events/sessions"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.capabilities.sessionLifecycle").value(false));
    }

    @Test
    public void patchAndListExposeArchivedAtAndArtifactCount() throws Exception {
        when(lifecycle.isEnabled()).thenReturn(true);
        RuntimeSessionSummaryDTO archived = new RuntimeSessionSummaryDTO("s-1", "已归档", "react-runtime",
                "ARCHIVED", "问题", null, 1, 1, 0, Instant.EPOCH, Instant.EPOCH, true,
                false, true, Instant.parse("2026-12-17T10:00:00Z"), 5);
        when(lifecycle.update("s-1", new SessionUpdateCommand(null, null, true))).thenReturn(archived);
        when(history.listSessions(10, null, null, true))
                .thenReturn(new RuntimeSessionPageDTO(List.of(archived), null, false,
                        new RuntimeSessionPageDTO.Capabilities(true)));

        mockMvc.perform(patch("/api/v1/runtime-events/sessions/s-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"archived\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.archived").value(true))
                .andExpect(jsonPath("$.data.archivedAt").isNotEmpty())
                .andExpect(jsonPath("$.data.artifactCount").value(5));

        mockMvc.perform(get("/api/v1/runtime-events/sessions")
                        .param("limit", "10")
                        .param("archived", "true"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.sessions[0].archivedAt").isNotEmpty())
                .andExpect(jsonPath("$.data.sessions[0].artifactCount").value(5));
    }

    private RuntimeSessionSummaryDTO summary(String sessionId, String title, boolean pinned, boolean archived) {
        return new RuntimeSessionSummaryDTO(sessionId, title, "react-runtime", "ACTIVE", "问题", null,
                1, 1, 0, Instant.EPOCH, Instant.EPOCH, true, pinned, archived);
    }
}
