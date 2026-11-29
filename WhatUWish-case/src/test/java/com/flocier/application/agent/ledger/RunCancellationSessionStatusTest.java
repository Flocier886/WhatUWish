package com.flocier.application.agent.ledger;

import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ILlmInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IToolInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerStats;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Instant;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 取消落账后会话必须回到 ACTIVE，且失败数不被取消抬高。 */
class RunCancellationSessionStatusTest {

    private static final String OWNER = "user-owner";

    private ISessionLedgerRepository sessions;
    private IRunLedgerRepository runs;
    private LedgerRecordingService service;

    @BeforeEach
    void setUp() {
        UserRequestContext.bind(new AuthenticatedUser(OWNER, "auth-owner", UserRole.USER));
        sessions = mock(ISessionLedgerRepository.class);
        runs = mock(IRunLedgerRepository.class);
        service = new LedgerRecordingService(sessions, runs,
                mock(ILlmInvocationLedgerRepository.class), mock(IToolInvocationLedgerRepository.class),
                mock(IArtifactLedgerRepository.class));
    }

    @AfterEach
    void tearDown() {
        UserRequestContext.clear();
    }

    @Test
    void cancelledRunWritesCancelledLedgerAndReactivatesSessionWithoutFailedCount() {
        Instant startedAt = Instant.EPOCH;
        RunLedgerEntity run = RunLedgerEntity.builder().runId("run-1").sessionId("session-1")
                .requestId("request-1").userId(OWNER).status("RUNNING").startedAt(startedAt).build();
        when(runs.findByRunId("run-1")).thenReturn(Optional.of(run));
        when(runs.countBySessionId("session-1")).thenReturn(RunLedgerStats.builder()
                .runCount(3).finishedRunCount(1).failedRunCount(0).build());
        SessionLedgerEntity session = SessionLedgerEntity.builder().sessionId("session-1").userId(OWNER)
                .status("COMPLETED").finishedRunCount(1).failedRunCount(0)
                .startedAt(startedAt).lastActiveAt(startedAt).build();
        when(sessions.findBySessionId("session-1")).thenReturn(Optional.of(session));

        service.recordRunFinished(context(), "CANCELLED", "运行已由用户停止，已完成 2 个工具调用；已产生的文件与产物保留。",
                "RUN_CANCELLED", "用户已停止运行");

        ArgumentCaptor<SessionLedgerEntity> updated = ArgumentCaptor.forClass(SessionLedgerEntity.class);
        verify(sessions).update(updated.capture());
        assertEquals("ACTIVE", updated.getValue().getStatus());
        assertEquals(0, updated.getValue().getFailedRunCount());
        assertEquals(1, updated.getValue().getFinishedRunCount());
        assertEquals("CANCELLED", run.getStatus());
        assertEquals("RUN_CANCELLED", run.getErrorCode());
        assertEquals("用户已停止运行", run.getErrorMessage());
    }

    private AgentContext context() {
        AgentContext context = AgentContext.builder().requestId("request-1").sessionId("session-1")
                .userId(OWNER).query("请完成任务").task("请完成任务").build();
        context.setAttribute("runId", "run-1");
        context.setAttribute("agentId", "react-runtime");
        return context;
    }
}
