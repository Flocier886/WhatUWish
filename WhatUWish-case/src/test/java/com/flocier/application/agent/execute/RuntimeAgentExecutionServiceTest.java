package com.flocier.application.agent.execute;

import com.flocier.application.agent.catalog.RuntimeAgentCatalog;
import com.flocier.application.agent.catalog.RuntimeAgentDescriptor;
import com.flocier.application.agent.desktopcontrol.DesktopControlApplicationService;
import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.execute.react.ReactAgentExecuteStrategy;
import com.flocier.types.exception.ConcurrentRunException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 派发入口的会话互斥：首个 Run 放行，第二个 409，终态/派发失败释放门。 */
class RuntimeAgentExecutionServiceTest {

    private static final String AGENT_ID = "react-runtime";
    private static final String SESSION_ID = "session-1";

    private final RuntimeAgentCatalog catalog = mock(RuntimeAgentCatalog.class);
    private final ReactAgentExecuteStrategy strategy = mock(ReactAgentExecuteStrategy.class);
    private final DesktopControlApplicationService desktop = mock(DesktopControlApplicationService.class);
    private final ThreadPoolExecutor executor = mock(ThreadPoolExecutor.class);
    private final RunCancellationRegistry registry = new RunCancellationRegistry();
    private final RuntimeAgentExecutionService service = new RuntimeAgentExecutionService();

    @BeforeEach
    void setUp() {
        when(catalog.requireAvailableAgent(AGENT_ID))
                .thenReturn(new RuntimeAgentDescriptor(AGENT_ID, "ReAct", "runtime", "REACT", true));
        ReflectionTestUtils.setField(service, "runtimeAgentCatalog", catalog);
        ReflectionTestUtils.setField(service, "reactAgentExecuteStrategy", strategy);
        ReflectionTestUtils.setField(service, "desktopControlApplicationService", desktop);
        ReflectionTestUtils.setField(service, "threadPoolExecutor", executor);
        ReflectionTestUtils.setField(service, "runCancellationRegistry", registry);
    }

    @Test
    void firstRunAcceptedAndRegistered() {
        service.dispatch(command("run-1"));

        assertTrue(registry.find("run-1").isPresent());
    }

    @Test
    void secondConcurrentRunInSameSessionIsRejected() {
        service.dispatch(command("run-1"));

        ConcurrentRunException error = assertThrows(ConcurrentRunException.class,
                () -> service.dispatch(command("run-2")));

        assertEquals("RUN_IN_PROGRESS", error.getCode());
        assertEquals("run-1", error.getActiveRunId());
        assertEquals(SESSION_ID, error.getActiveSessionId());
        assertFalse(registry.find("run-2").isPresent());
    }

    @Test
    void terminalStateReleasesGateForNextRun() {
        service.dispatch(command("run-1"));
        // 模拟 worker 在终态时由执行策略调用 acknowledgeTerminal。
        registry.acknowledgeTerminal("run-1", "COMPLETED");

        assertDoesNotThrow(() -> service.dispatch(command("run-2")));
    }

    @Test
    void dispatchFailureReleasesGate() {
        doThrow(new RejectedExecutionException("pool saturated"))
                .when(executor).execute(any(Runnable.class));

        assertThrows(RejectedExecutionException.class, () -> service.dispatch(command("run-1")));
        assertFalse(registry.find("run-1").isPresent());
        assertDoesNotThrow(() -> registry.register("run-2", SESSION_ID));
    }

    @Test
    void executionFailureBeforeStrategyCleanupReleasesGate() throws Exception {
        // 让线程池同步执行；执行策略在登记自身令牌前抛错，入口 catch 必须兜底释放会话门。
        doAnswer(invocation -> {
            ((Runnable) invocation.getArgument(0)).run();
            return null;
        }).when(executor).execute(any(Runnable.class));
        doThrow(new IllegalStateException("boom")).when(strategy).execute(any(), any());

        service.dispatch(command("run-1"));

        assertFalse(registry.find("run-1").isPresent());
        assertDoesNotThrow(() -> registry.register("run-2", SESSION_ID));
    }

    @Test
    void resumeDispatchTakesSessionGateAndReportsActiveRun() {
        registry.register("live-run", SESSION_ID);

        ConcurrentRunException error = assertThrows(ConcurrentRunException.class,
                () -> service.dispatchResume(command("resume-run")));

        assertEquals("RUN_IN_PROGRESS", error.getCode());
        assertEquals("live-run", error.getActiveRunId());
        assertEquals(SESSION_ID, error.getActiveSessionId());
        assertFalse(registry.find("resume-run").isPresent());
        verify(executor, never()).execute(any(Runnable.class));
    }

    @Test
    void sameResumeRunIdIsIdempotent() {
        service.dispatchResume(command("resume-run"));

        assertDoesNotThrow(() -> service.dispatchResume(command("resume-run")));
        assertTrue(registry.find("resume-run").isPresent());
    }

    @Test
    void resumeInDifferentSessionCanRunConcurrently() {
        registry.register("live-run", SESSION_ID);

        AgentExecuteCommand otherSession = AgentExecuteCommand.builder()
                .aiAgentId(AGENT_ID).message("hi").sessionId("session-2").userId("user-a")
                .requestId("req-resume-2").runId("resume-run-2").build();

        assertDoesNotThrow(() -> service.dispatchResume(otherSession));
    }

    private AgentExecuteCommand command(String runId) {
        return AgentExecuteCommand.builder()
                .aiAgentId(AGENT_ID)
                .message("hi")
                .sessionId(SESSION_ID)
                .userId("user-a")
                .requestId("req-" + runId)
                .runId(runId)
                .build();
    }
}
