package com.flocier.test.trigger;

import com.flocier.application.agent.execute.inject.RunInjectResultDTO;
import com.flocier.application.agent.execute.inject.RunInjectService;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.RunInjectController;
import com.flocier.types.auth.exception.AuthenticationException;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.BadRequestException;
import org.junit.Before;
import org.junit.Test;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** POST /runs/{runId}/inject 的响应矩阵：200 四种 mode、400、404、401。 */
public class RunInjectControllerTest {

    private RunInjectService injectService;
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        injectService = mock(RunInjectService.class);
        RunInjectController controller = new RunInjectController();
        ReflectionTestUtils.setField(controller, "runInjectService", injectService);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @Test
    public void queuedReturns200WithAcceptedEnvelope() throws Exception {
        when(injectService.inject("run-1", "先查官方文档"))
                .thenReturn(new RunInjectResultDTO(true, "queued", "run-1", null));

        mockMvc.perform(post("/api/v1/runtime-events/runs/run-1/inject")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"先查官方文档\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.info").value("已加入运行指导"))
                .andExpect(jsonPath("$.data.accepted").value(true))
                .andExpect(jsonPath("$.data.mode").value("queued"))
                .andExpect(jsonPath("$.data.runId").value("run-1"));
    }

    @Test
    public void newRunRejectionReturns200WithMessage() throws Exception {
        when(injectService.inject(eq("run-1"), anyString()))
                .thenReturn(new RunInjectResultDTO(false, "new_run", "run-1",
                        "当前运行已结束，请作为新消息发送"));

        mockMvc.perform(post("/api/v1/runtime-events/runs/run-1/inject")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"guidance\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value("0000"))
                .andExpect(jsonPath("$.info").value("当前运行已结束，请作为新消息发送"))
                .andExpect(jsonPath("$.data.accepted").value(false))
                .andExpect(jsonPath("$.data.mode").value("new_run"))
                .andExpect(jsonPath("$.data.message").value("当前运行已结束，请作为新消息发送"));
    }

    @Test
    public void cancellingRejectionReturns200() throws Exception {
        when(injectService.inject(eq("run-1"), anyString()))
                .thenReturn(new RunInjectResultDTO(false, "cancelling", "run-1", "正在停止，未加入指导"));

        mockMvc.perform(post("/api/v1/runtime-events/runs/run-1/inject")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"guidance\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accepted").value(false))
                .andExpect(jsonPath("$.data.mode").value("cancelling"))
                .andExpect(jsonPath("$.info").value("正在停止，未加入指导"));
    }

    @Test
    public void waitingUserInputRejectionReturns200() throws Exception {
        when(injectService.inject(eq("run-1"), anyString()))
                .thenReturn(new RunInjectResultDTO(false, "waiting_user_input", "run-1",
                        "当前运行正在等待你的回答，请先回答或作为新消息继续"));

        mockMvc.perform(post("/api/v1/runtime-events/runs/run-1/inject")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"guidance\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.accepted").value(false))
                .andExpect(jsonPath("$.data.mode").value("waiting_user_input"));
    }

    @Test
    public void emptyTextReturns400WithStableCode() throws Exception {
        when(injectService.inject(eq("run-1"), anyString()))
                .thenThrow(new BadRequestException("RUN_INJECT_TEXT_EMPTY", "指导内容不能为空"));

        mockMvc.perform(post("/api/v1/runtime-events/runs/run-1/inject")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"   \"}"))
                .andExpect(status().isBadRequest())
                .andExpect(header().exists("X-Trace-Id"))
                .andExpect(jsonPath("$.code").value("RUN_INJECT_TEXT_EMPTY"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.info").value("指导内容不能为空"));
    }

    @Test
    public void oversizedTextReturns400WithStableCode() throws Exception {
        when(injectService.inject(eq("run-1"), anyString()))
                .thenThrow(new BadRequestException("RUN_INJECT_TEXT_TOO_LONG", "指导内容不能超过 8000 个字符"));

        mockMvc.perform(post("/api/v1/runtime-events/runs/run-1/inject")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"" + "a".repeat(8001) + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("RUN_INJECT_TEXT_TOO_LONG"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"));
    }

    @Test
    public void crossUserOrMissingRunIsHiddenAs404() throws Exception {
        when(injectService.inject(eq("run-1"), anyString()))
                .thenThrow(new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "运行不存在或已被删除"));

        mockMvc.perform(post("/api/v1/runtime-events/runs/run-1/inject")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"guidance\"}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.info").value("运行不存在或已被删除"));
    }

    @Test
    public void unauthenticatedRequestReturns401() throws Exception {
        when(injectService.inject(eq("run-1"), anyString()))
                .thenThrow(new AuthenticationException("UNAUTHENTICATED", "当前请求缺少认证身份"));

        mockMvc.perform(post("/api/v1/runtime-events/runs/run-1/inject")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"guidance\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error.code").value("AUTH_REQUIRED"));
    }
}
