package com.flocier.test.trigger;

import com.flocier.application.agent.authorization.ConversationSessionAuthorizationService;
import com.flocier.application.agent.catalog.RuntimeAgentCatalog;
import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.application.agent.execute.RuntimeAgentExecutionService;
import com.flocier.application.agent.file.ConversationFileService;
import com.flocier.application.agent.file.ConversationFileSessionService;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSessionRegistry;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSubscription;
import com.flocier.application.agent.runtimeevent.supersede.RunSessionMutex;
import com.flocier.application.agent.runtimeevent.supersede.RunSupersessionService;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.RuntimeEventController;
import com.flocier.trigger.http.support.TraceIdFilter;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.exception.BizException;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;
import java.util.concurrent.ScheduledFuture;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * OM-14/D044：POST /api/v1/runtime-events/run 的直接调用与 UI 使用同一 JSON 契约；
 * 必填缺失、body 不合法、不支持的 Agent 都必须在写 SSE 响应头或创建 Run 之前返回统一 400 JSON 外壳。
 */
public class RuntimeEventRunContractControllerTest {

    private final RuntimeAgentCatalog catalog = mock(RuntimeAgentCatalog.class);
    private final RuntimeAgentExecutionService execution = mock(RuntimeAgentExecutionService.class);
    private final RuntimeEventSessionRegistry registry = mock(RuntimeEventSessionRegistry.class);
    private final RuntimeEventSubscription subscription = mock(RuntimeEventSubscription.class);
    private final ScheduledFuture<?> heartbeat = mock(ScheduledFuture.class);
    private final ConversationFileSessionService fileSessions = mock(ConversationFileSessionService.class);
    private final ConversationFileService files = mock(ConversationFileService.class);
    private final ConversationSessionAuthorizationService authorization =
            mock(ConversationSessionAuthorizationService.class);
    private final RunSupersessionService supersession = mock(RunSupersessionService.class);
    private final RuntimeEventController controller = new RuntimeEventController();
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        UserRequestContext.bind(new AuthenticatedUser("user-a", "auth-user-a", UserRole.USER));
        ReflectionTestUtils.setField(controller, "runtimeAgentCatalog", catalog);
        ReflectionTestUtils.setField(controller, "runtimeAgentExecutionService", execution);
        ReflectionTestUtils.setField(controller, "runtimeEventSessionRegistry", registry);
        ReflectionTestUtils.setField(controller, "conversationFileSessionService", fileSessions);
        ReflectionTestUtils.setField(controller, "conversationFileService", files);
        ReflectionTestUtils.setField(controller, "conversationSessionAuthorizationService", authorization);
        ReflectionTestUtils.setField(controller, "runSessionMutex", new RunSessionMutex());
        ReflectionTestUtils.setField(controller, "runSupersessionService", supersession);
        when(registry.subscribe(any(), any())).thenReturn(subscription);
        doReturn(heartbeat).when(registry).scheduleHeartbeat(any());
        when(files.resolveSelection(any(), any())).thenReturn(List.of());
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new TraceIdFilter())
                .build();
    }

    @After
    public void tearDown() {
        UserRequestContext.clear();
    }

    @Test
    public void directJsonRunUsesSameContractAndStartsSse() throws Exception {
        MvcResult result = mockMvc.perform(post("/api/v1/runtime-events/run")
                        .contentType(MediaType.APPLICATION_JSON)
                        .accept(MediaType.TEXT_EVENT_STREAM)
                        .content("{\"aiAgentId\":\"react-runtime\",\"message\":\"你好\",\"sessionId\":\"sess-1\"}"))
                .andExpect(request().asyncStarted())
                .andExpect(header().exists("X-Run-Id"))
                .andExpect(header().exists("X-Request-Id"))
                .andReturn();

        assertNotNull(result.getResponse().getHeader("X-Run-Id"));
        assertNotNull(result.getResponse().getHeader("X-Request-Id"));
        assertEquals("text/event-stream", result.getResponse().getContentType() == null
                ? null : result.getResponse().getContentType().replace(";charset=UTF-8", "")
                .replace(";charset=utf-8", ""));
        ArgumentCaptor<AgentExecuteCommand> command = ArgumentCaptor.forClass(AgentExecuteCommand.class);
        verify(execution).dispatch(command.capture());
        assertEquals("react-runtime", command.getValue().getAiAgentId());
        assertEquals("sess-1", command.getValue().getSessionId());
        assertEquals("你好", command.getValue().getMessage());
        assertEquals("user-a", command.getValue().getUserId());
    }

    @Test
    public void malformedJsonReturnsUnifiedValidationEnvelopeWithoutStartingSse() throws Exception {
        mockMvc.perform(post("/api/v1/runtime-events/run")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{not-json"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.code").value("400"))
                .andExpect(jsonPath("$.error.traceId").isNotEmpty())
                .andExpect(header().doesNotExist("X-Run-Id"))
                .andExpect(header().doesNotExist("X-Request-Id"));

        verify(registry, never()).subscribe(any(), any());
        verify(execution, never()).dispatch(any());
    }

    @Test
    public void missingRequiredFieldsReturnValidationCodeBeforeSse() throws Exception {
        mockMvc.perform(post("/api/v1/runtime-events/run")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sessionId\":\"sess-1\",\"message\":\"hi\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.info").value("运行请求缺少必填字段：aiAgentId/sessionId"))
                .andExpect(header().doesNotExist("X-Run-Id"));

        mockMvc.perform(post("/api/v1/runtime-events/run")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"aiAgentId\":\"react-runtime\",\"message\":\"hi\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"))
                .andExpect(header().doesNotExist("X-Run-Id"));

        verify(registry, never()).subscribe(any(), any());
        verify(execution, never()).dispatch(any());
    }

    @Test
    public void unsupportedAgentReturnsStable400CodeInsteadOf500() throws Exception {
        when(catalog.requireAvailableAgent("legacy-agent"))
                .thenThrow(new BizException("当前 Runtime Event API 不支持启动 agentId: legacy-agent"));

        mockMvc.perform(post("/api/v1/runtime-events/run")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"aiAgentId\":\"legacy-agent\",\"message\":\"hi\",\"sessionId\":\"sess-1\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("UNSUPPORTED_AGENT"))
                .andExpect(jsonPath("$.error.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.info").value("当前运行接口不支持该 Agent"))
                .andExpect(header().doesNotExist("X-Run-Id"));

        verify(registry, never()).subscribe(any(), any());
        verify(execution, never()).dispatch(any());
        verify(fileSessions, never()).requireForRun(any(), org.mockito.ArgumentMatchers.anyBoolean());
        verify(authorization, never()).requireRunStartAccess(any(), any());
    }
}
