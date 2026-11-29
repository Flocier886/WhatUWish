package com.flocier.test.trigger;

import com.flocier.application.agent.execute.cancel.RunCancelResultDTO;
import com.flocier.application.agent.execute.cancel.RunCancellationService;
import com.flocier.application.agent.execute.cancel.RunNotCancellableException;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.RuntimeEventController;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.junit.Before;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** POST /runs/{runId}/cancel 的响应矩阵：200 受理/幂等、409、404、401。 */
public class RunCancellationControllerTest {

    private RunCancellationService cancellationService;
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        cancellationService = mock(RunCancellationService.class);
        RuntimeEventController controller = new RuntimeEventController();
        ReflectionTestUtils.setField(controller, "runCancellationService", cancellationService);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @Test
    public void acceptedCancellationReturns200CanceLLING() throws Exception {
        when(cancellationService.cancel("run-1"))
                .thenReturn(new RunCancelResultDTO("run-1", "CANCELLING", true));

        mockMvc.perform(post("/api/v1/runtime-events/runs/run-1/cancel"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.info").value("已请求停止"))
                .andExpect(jsonPath("$.data.runId").value("run-1"))
                .andExpect(jsonPath("$.data.status").value("CANCELLING"))
                .andExpect(jsonPath("$.data.accepted").value(true));
    }

    @Test
    public void duplicateCancellationReturns200WithTerminalStatusAndNotAccepted() throws Exception {
        when(cancellationService.cancel("run-1"))
                .thenReturn(new RunCancelResultDTO("run-1", "CANCELLED", false));

        mockMvc.perform(post("/api/v1/runtime-events/runs/run-1/cancel"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.info").value("运行已结束"))
                .andExpect(jsonPath("$.data.status").value("CANCELLED"))
                .andExpect(jsonPath("$.data.accepted").value(false));
    }

    @Test
    public void missingLiveTokenReturns409RunNotCancellableWithBackAction() throws Exception {
        when(cancellationService.cancel("run-1")).thenThrow(new RunNotCancellableException("run-1"));

        mockMvc.perform(post("/api/v1/runtime-events/runs/run-1/cancel"))
                .andExpect(status().isConflict())
                .andExpect(header().exists("X-Trace-Id"))
                .andExpect(jsonPath("$.code").value("RUN_NOT_CANCELLABLE"))
                .andExpect(jsonPath("$.error.code").value("RUN_NOT_CANCELLABLE"))
                .andExpect(jsonPath("$.error.retryable").value(false))
                .andExpect(jsonPath("$.error.action").value("BACK"))
                .andExpect(jsonPath("$.info").value("该运行已经结束，无需停止。"));
    }

    @Test
    public void crossUserRunIsHiddenAs404() throws Exception {
        when(cancellationService.cancel("run-1"))
                .thenThrow(new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "运行不存在或已被删除"));

        mockMvc.perform(post("/api/v1/runtime-events/runs/run-1/cancel"))
                .andExpect(status().isNotFound())
                .andExpect(header().exists("X-Trace-Id"))
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.info").value("运行不存在或已被删除"));
    }

    @Test
    public void unauthenticatedRequestReturns401() throws Exception {
        when(cancellationService.cancel("run-1"))
                .thenThrow(new AuthenticationException("UNAUTHENTICATED", "当前请求缺少认证身份"));

        mockMvc.perform(post("/api/v1/runtime-events/runs/run-1/cancel"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error.code").value("AUTH_REQUIRED"));
    }
}
