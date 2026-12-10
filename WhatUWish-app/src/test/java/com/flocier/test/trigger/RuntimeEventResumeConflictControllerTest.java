package com.flocier.test.trigger;

import com.flocier.application.agent.catalog.RuntimeAgentCatalog;
import com.flocier.application.agent.desktopcontrol.DesktopControlApplicationService;
import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.application.agent.execute.RuntimeAgentExecutionService;
import com.flocier.application.agent.file.ConversationFileSessionService;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSessionRegistry;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSubscription;
import com.flocier.application.agent.userinput.UserInputApplicationService;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.trigger.http.ApiExceptionHandler;
import com.flocier.trigger.http.RuntimeEventController;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.exception.ConcurrentRunException;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.concurrent.ScheduledFuture;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.fail;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 续跑 409：认领回滚、SSE 订阅释放，错误交给统一 JSON 出口。 */
public class RuntimeEventResumeConflictControllerTest {

    private static final String SESSION_ID = "session-1";
    private static final String MESSAGE = "当前会话已有运行中的任务，请等待完成或先停止";

    private final ConversationFileSessionService fileSessions = mock(ConversationFileSessionService.class);
    private final DesktopControlApplicationService desktop = mock(DesktopControlApplicationService.class);
    private final UserInputApplicationService userInput = mock(UserInputApplicationService.class);
    private final RuntimeAgentCatalog catalog = mock(RuntimeAgentCatalog.class);
    private final RuntimeAgentExecutionService execution = mock(RuntimeAgentExecutionService.class);
    private final RuntimeEventSessionRegistry registry = mock(RuntimeEventSessionRegistry.class);
    private final RuntimeEventSubscription subscription = mock(RuntimeEventSubscription.class);
    private final ScheduledFuture<?> heartbeat = mock(ScheduledFuture.class);
    private final RuntimeEventController controller = new RuntimeEventController();
    private MockMvc mockMvc;

    @Before
    public void setUp() {
        UserRequestContext.bind(new AuthenticatedUser("user-a", "auth-user-a", UserRole.USER));
        ReflectionTestUtils.setField(controller, "conversationFileSessionService", fileSessions);
        ReflectionTestUtils.setField(controller, "desktopControlApplicationService", desktop);
        ReflectionTestUtils.setField(controller, "userInputApplicationService", userInput);
        ReflectionTestUtils.setField(controller, "runtimeAgentCatalog", catalog);
        ReflectionTestUtils.setField(controller, "runtimeAgentExecutionService", execution);
        ReflectionTestUtils.setField(controller, "runtimeEventSessionRegistry", registry);
        when(registry.subscribe(any(), any())).thenReturn(subscription);
        // ScheduledFuture<?> 的 capture 无法直接 thenReturn；doReturn 绕过泛型检查。
        doReturn(heartbeat).when(registry).scheduleHeartbeat(any());
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .build();
    }

    @After
    public void tearDown() {
        UserRequestContext.clear();
    }

    @Test
    public void desktopResumeConflictRollsBackClaimAndReleasesSse() throws Exception {
        DesktopControlRecord record = desktopRecord();
        when(desktop.requireResume("resume-desktop-1")).thenReturn(record);
        when(desktop.claimResume(SESSION_ID, "resume-desktop-1")).thenReturn(record);
        doThrow(new ConcurrentRunException("RUN_IN_PROGRESS", MESSAGE, "run-active", SESSION_ID))
                .when(execution).dispatchResume(any());

        MockHttpServletResponse response = new MockHttpServletResponse();
        try {
            controller.resumeDesktopControl(SESSION_ID,
                    new RuntimeEventController.DesktopResumeRequest("resume-desktop-1"), response);
            fail("会话门冲突不应启动续跑");
        } catch (ConcurrentRunException expected) {
            assertEquals("run-active", expected.getActiveRunId());
        }

        verify(desktop).rollbackResumeClaim("dc-1");
        verify(subscription).close();
        verify(heartbeat).cancel(false);
        assertFalse(response.isCommitted());
    }

    @Test
    public void desktopResumeConflictReturns409WithActiveRunDetails() throws Exception {
        DesktopControlRecord record = desktopRecord();
        when(desktop.requireResume("resume-desktop-1")).thenReturn(record);
        when(desktop.claimResume(SESSION_ID, "resume-desktop-1")).thenReturn(record);
        doThrow(new ConcurrentRunException("RUN_IN_PROGRESS", MESSAGE, "run-active", SESSION_ID))
                .when(execution).dispatchResume(any());

        mockMvc.perform(post("/api/v1/runtime-events/sessions/" + SESSION_ID + "/desktop-controls/resume")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"resumeRequestId\":\"resume-desktop-1\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("RUN_IN_PROGRESS"))
                .andExpect(jsonPath("$.error.code").value("CONFLICT"))
                .andExpect(jsonPath("$.error.details.activeRunId").value("run-active"))
                .andExpect(jsonPath("$.error.details.activeSessionId").value(SESSION_ID))
                .andExpect(jsonPath("$.error.message").value(MESSAGE));

        verify(desktop).rollbackResumeClaim("dc-1");
    }

    @Test
    public void userInputResumeConflictRollsBackClaimAndReleasesSse() throws Exception {
        UserInputRequestRecord record = userInputRecord();
        when(userInput.requireResume(SESSION_ID, "resume-ui-1")).thenReturn(record);
        ArgumentCaptor<AgentExecuteCommand> command = ArgumentCaptor.forClass(AgentExecuteCommand.class);
        doThrow(new ConcurrentRunException("RUN_IN_PROGRESS", MESSAGE, "run-active", SESSION_ID))
                .when(execution).dispatchResume(command.capture());

        MockHttpServletResponse response = new MockHttpServletResponse();
        try {
            controller.resumeUserInput(SESSION_ID,
                    new RuntimeEventController.UserInputResumeRequest("resume-ui-1", "react"), response);
            fail("会话门冲突不应启动续跑");
        } catch (ConcurrentRunException expected) {
            assertEquals("run-active", expected.getActiveRunId());
        }

        String runId = command.getValue().getRunId();
        verify(userInput).claimResume(SESSION_ID, "resume-ui-1", runId);
        verify(userInput).releaseResumeClaim("ui-1", runId);
        verify(subscription).close();
        verify(heartbeat).cancel(false);
        assertFalse(response.isCommitted());
    }

    private DesktopControlRecord desktopRecord() {
        DesktopControlRecord record = new DesktopControlRecord();
        record.setControlId("dc-1");
        record.setSessionId(SESSION_ID);
        record.setUserId("user-a");
        record.setAgentId("react");
        record.setResumeRequestId("resume-desktop-1");
        record.setResumeRunId("run-resume-1");
        return record;
    }

    private UserInputRequestRecord userInputRecord() {
        UserInputRequestRecord record = new UserInputRequestRecord();
        record.setRequestId("ui-1");
        record.setRunId("run-source");
        record.setSessionId(SESSION_ID);
        record.setUserId("user-a");
        record.setResumeRequestId("resume-ui-1");
        return record;
    }
}
