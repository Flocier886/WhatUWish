package com.flocier.test.trigger;

import com.flocier.application.agent.userinput.UserInputApplicationService;
import com.flocier.application.agent.userinput.UserInputRequestDTO;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.RuntimeEventController;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.junit.Before;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 会话级待答 GET：200 返回 run/session/questions；跨用户/不存在统一 404。 */
public class RuntimeEventUserInputsControllerTest {

    private UserInputApplicationService userInputApplicationService;
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        userInputApplicationService = mock(UserInputApplicationService.class);
        RuntimeEventController controller = new RuntimeEventController();
        ReflectionTestUtils.setField(controller, "userInputApplicationService", userInputApplicationService);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @Test
    public void sessionUserInputsReturnsPendingList() throws Exception {
        when(userInputApplicationService.listPendingBySession("session-1")).thenReturn(List.of(dto()));

        mockMvc.perform(get("/api/v1/runtime-events/sessions/session-1/user-inputs"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.data.length()").value(1))
                .andExpect(jsonPath("$.data[0].requestId").value("ui_1"))
                .andExpect(jsonPath("$.data[0].runId").value("run-1"))
                .andExpect(jsonPath("$.data[0].sessionId").value("session-1"))
                .andExpect(jsonPath("$.data[0].status").value("PENDING"))
                .andExpect(jsonPath("$.data[0].questions.length()").value(1));
    }

    @Test
    public void crossUserOrUnknownSessionIs404() throws Exception {
        when(userInputApplicationService.listPendingBySession("session-1"))
                .thenThrow(new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "会话不存在或已被删除"));

        mockMvc.perform(get("/api/v1/runtime-events/sessions/session-1/user-inputs"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

    private UserInputRequestDTO dto() {
        return new UserInputRequestDTO("ui_1", "run-1", "session-1", "QUESTION", "用什么口径？",
                List.of(Map.of("id", "opt_1", "label", "按注册时间")), true, "PENDING",
                null, null, Instant.parse("2026-12-11T10:00:00Z"), Instant.parse("2026-12-11T09:00:00Z"),
                null, null, null,
                List.of(Map.of("id", "q1", "question", "用什么口径？")), null);
    }
}
