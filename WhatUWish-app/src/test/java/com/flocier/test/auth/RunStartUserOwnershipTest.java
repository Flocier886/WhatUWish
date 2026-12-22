package com.flocier.test.auth;

import com.flocier.api.dto.AutoAgentRequestDTO;
import com.flocier.application.agent.authorization.ConversationSessionAuthorizationService;
import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.application.agent.file.ConversationFileService;
import com.flocier.application.agent.file.ConversationFileSessionService;
import com.flocier.application.agent.catalog.RuntimeAgentCatalog;
import com.flocier.application.agent.execute.RuntimeAgentExecutionService;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventSessionRegistry;
import com.flocier.application.agent.runtimeevent.supersede.RunSessionMutex;
import com.flocier.application.agent.runtimeevent.supersede.RunSupersessionService;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryConversationFileRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import com.flocier.trigger.http.RuntimeEventController;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Collections;

/**
 * Run 启动链路的用户归属回归测试。
 *
 * <p>身份只来自服务端认证边界：Run/Session 落库的 userId 由请求上下文决定，
 * 客户端 DTO 不提供 userId 字段，因此伪造 JSON 字段不会改变归属。</p>
 */
public class RunStartUserOwnershipTest {

    private final InMemorySessionLedgerRepository sessionRepository = new InMemorySessionLedgerRepository();
    private final InMemoryRunLedgerRepository runRepository = new InMemoryRunLedgerRepository();
    private final LedgerRecordingService recordingService = new LedgerRecordingService(
            sessionRepository,
            runRepository,
            new InMemoryLlmInvocationLedgerRepository(),
            new InMemoryToolInvocationLedgerRepository(),
            new InMemoryArtifactLedgerRepository());

    private final RuntimeAgentCatalog catalog = Mockito.mock(RuntimeAgentCatalog.class);
    private final RuntimeAgentExecutionService executionService = Mockito.mock(RuntimeAgentExecutionService.class);
    private final RuntimeEventSessionRegistry sessionRegistry = Mockito.mock(RuntimeEventSessionRegistry.class);
    private final RunSupersessionService runSupersessionService = Mockito.mock(RunSupersessionService.class);
    private final ConversationFileSessionService fileSessionService = Mockito.mock(ConversationFileSessionService.class);
    private final ConversationFileService fileService = Mockito.mock(ConversationFileService.class);
    private final InMemoryConversationFileRepository fileRepository = new InMemoryConversationFileRepository();
    private final ConversationSessionAuthorizationService authorizationService =
            new ConversationSessionAuthorizationService(sessionRepository, fileRepository, false);
    private final RuntimeEventController controller = new RuntimeEventController();

    @Before
    public void setUpController() {
        ReflectionTestUtils.setField(controller, "runtimeAgentCatalog", catalog);
        ReflectionTestUtils.setField(controller, "runtimeAgentExecutionService", executionService);
        ReflectionTestUtils.setField(controller, "runtimeEventSessionRegistry", sessionRegistry);
        ReflectionTestUtils.setField(controller, "conversationFileSessionService", fileSessionService);
        ReflectionTestUtils.setField(controller, "conversationFileService", fileService);
        ReflectionTestUtils.setField(controller, "conversationSessionAuthorizationService", authorizationService);
        ReflectionTestUtils.setField(controller, "runSessionMutex", new RunSessionMutex());
        ReflectionTestUtils.setField(controller, "runSupersessionService", runSupersessionService);
        Mockito.when(fileService.resolveSelection(Mockito.any(), Mockito.any())).thenReturn(Collections.emptyList());
    }

    @After
    public void cleanup() {
        UserRequestContext.clear();
    }

    @Test
    public void runStartShouldPersistOwnerOnSessionAndRun() {
        AgentContext context = context("session-owner", "run-owner", "user-a");

        recordingService.recordRunStarted(context, "agent-test", "runtime_event");
        recordingService.recordRunFinished(context, "COMPLETED", "done", null, null);

        Assert.assertEquals("user-a", session("session-owner").getUserId());
        Assert.assertEquals("user-a", run("run-owner").getUserId());
    }

    @Test
    public void runStartShouldFallbackToThreadBoundUserForAsyncExecution() {
        UserRequestContext.bind(user("user-b"));
        AgentContext context = context("session-async", "run-async", null);

        recordingService.recordRunStarted(context, "agent-test", "runtime_event");

        Assert.assertEquals("user-b", session("session-async").getUserId());
        Assert.assertEquals("user-b", run("run-async").getUserId());
    }

    @Test
    public void runStartShouldRejectCrossUserSession() {
        recordingService.recordRunStarted(context("session-shared", "run-a", "user-a"), "agent-test", "runtime_event");

        try {
            recordingService.recordRunStarted(context("session-shared", "run-b", "user-b"), "agent-test", "runtime_event");
            Assert.fail("跨用户会话不应允许启动新 Run");
        } catch (ResourceAccessDeniedException expected) {
            Assert.assertEquals("RESOURCE_NOT_FOUND", expected.getCode());
        }
        Assert.assertNull(runRepository.findByRunId("run-b").orElse(null));
        Assert.assertEquals("user-a", session("session-shared").getUserId());
    }

    @Test
    public void legacySessionShouldBeDeniedToNormalUser() {
        recordingService.recordRunStarted(context("session-legacy", "run-legacy", null), "agent-test", "runtime_event");
        Assert.assertNull(session("session-legacy").getUserId());

        UserRequestContext.bind(user("user-c"));
        try {
            recordingService.recordRunStarted(context("session-legacy", "run-legacy-user", "user-c"), "agent-test", "runtime_event");
            Assert.fail("历史空归属会话不应放行普通用户");
        } catch (ResourceAccessDeniedException expected) {
            Assert.assertEquals("RESOURCE_NOT_FOUND", expected.getCode());
        }
        Assert.assertNull(runRepository.findByRunId("run-legacy-user").orElse(null));
    }

    @Test
    public void legacySessionShouldBeContinuableByAdminWithoutTakingOwnership() {
        recordingService.recordRunStarted(context("session-legacy-admin", "run-legacy-admin", null), "agent-test", "runtime_event");

        UserRequestContext.bind(admin("user-admin"));
        recordingService.recordRunStarted(
                context("session-legacy-admin", "run-legacy-admin-2", "user-admin"), "agent-test", "runtime_event");

        // 历史会话保持空归属，避免把共享历史数据转换成管理员私有数据。
        Assert.assertNull(session("session-legacy-admin").getUserId());
        Assert.assertEquals("user-admin", run("run-legacy-admin-2").getUserId());
    }

    @Test
    public void clientForgedUserIdShouldBeIgnoredOnRunStart() throws Exception {
        UserRequestContext.bind(user("user-real"));
        sessionRepository.save(SessionLedgerEntity.builder()
                .sessionId("session-forged").userId("user-real").build());
        // 模拟客户端 JSON 携带 userId；DTO 没有该属性，反序列化后不保留。
        AutoAgentRequestDTO request = Jackson2ObjectMapperBuilder.json().build().readValue(
                "{\"aiAgentId\":\"react\",\"message\":\"hi\",\"sessionId\":\"session-forged\",\"userId\":\"attacker\"}",
                AutoAgentRequestDTO.class);

        controller.run(request, new MockHttpServletResponse());

        ArgumentCaptor<AgentExecuteCommand> captor = ArgumentCaptor.forClass(AgentExecuteCommand.class);
        Mockito.verify(executionService).dispatch(captor.capture());
        Assert.assertEquals("user-real", captor.getValue().getUserId());
        Assert.assertEquals("session-forged", captor.getValue().getSessionId());
    }

    @Test
    public void otherUsersSessionIsRejectedBeforeSseAndDispatch() throws Exception {
        UserRequestContext.bind(user("user-b"));
        sessionRepository.save(SessionLedgerEntity.builder()
                .sessionId("session-other").userId("user-a").build());
        MockHttpServletResponse response = new MockHttpServletResponse();

        try {
            controller.run(request("session-other"), response);
            Assert.fail("他人会话不应允许启动 Run");
        } catch (ResourceAccessDeniedException expected) {
            Assert.assertEquals("RESOURCE_NOT_FOUND", expected.getCode());
        }

        assertNoSseStarted(response);
    }

    @Test
    public void unknownSessionIsRejectedBeforeSseAndDispatch() throws Exception {
        UserRequestContext.bind(user("user-b"));
        MockHttpServletResponse response = new MockHttpServletResponse();

        try {
            controller.run(request("session-unknown"), response);
            Assert.fail("未知会话不应允许启动 Run");
        } catch (ResourceAccessDeniedException expected) {
            Assert.assertEquals("RESOURCE_NOT_FOUND", expected.getCode());
        }

        assertNoSseStarted(response);
    }

    private AutoAgentRequestDTO request(String sessionId) {
        AutoAgentRequestDTO request = new AutoAgentRequestDTO();
        request.setAiAgentId("react");
        request.setMessage("hi");
        request.setSessionId(sessionId);
        return request;
    }

    /** 拒绝必须发生在 setContentType/派发之前：没有 SSE 头，也没有建立订阅或启动 Run。 */
    private void assertNoSseStarted(MockHttpServletResponse response) {
        Assert.assertNull(response.getContentType());
        Assert.assertNull(response.getHeader("X-Run-Id"));
        Assert.assertNull(response.getHeader("X-Request-Id"));
        Mockito.verify(executionService, Mockito.never()).dispatch(Mockito.any());
        Mockito.verifyNoInteractions(sessionRegistry);
    }

    private AgentContext context(String sessionId, String runId, String userId) {
        AgentContext context = AgentContext.builder()
                .requestId("req-" + runId)
                .userId(userId)
                .sessionId(sessionId)
                .traceId("trace-" + runId)
                .build();
        context.setAttribute("runId", runId);
        return context;
    }

    private SessionLedgerEntity session(String sessionId) {
        return sessionRepository.findBySessionId(sessionId).orElse(null);
    }

    private RunLedgerEntity run(String runId) {
        return runRepository.findByRunId(runId).orElse(null);
    }

    private AuthenticatedUser user(String userId) {
        return new AuthenticatedUser(userId, "auth-session-" + userId, UserRole.USER);
    }

    private AuthenticatedUser admin(String userId) {
        return new AuthenticatedUser(userId, "auth-session-" + userId, UserRole.ADMIN);
    }
}
