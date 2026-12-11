package com.flocier.application.agent.runtimeevent.follow;

import com.flocier.application.agent.authorization.ConversationSessionAuthorizationService;
import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryQueryService;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeHistoryEventDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionHistoryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionSummaryDTO;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 会话级跟随流的 Run 解析：活跃优先、无活跃回放最近、跨 Run 不混流、跨用户 404。 */
class SessionFollowApplicationServiceTest {

    private static final String SESSION_ID = "session-1";
    private static final String ACTIVE_RUN_ID = "run-active";
    private static final String OLD_RUN_ID = "run-old";
    private static final String OTHER_SESSION = "session-2";

    private RuntimeHistoryQueryService history;
    private RunCancellationRegistry cancellationRegistry;
    private ConversationSessionAuthorizationService authorization;
    private SessionFollowApplicationService service;

    @BeforeEach
    void setUp() {
        UserRequestContext.bind(new AuthenticatedUser("user-1", null, UserRole.USER));
        history = mock(RuntimeHistoryQueryService.class);
        cancellationRegistry = new RunCancellationRegistry();
        authorization = mock(ConversationSessionAuthorizationService.class);
        service = new SessionFollowApplicationService(history, cancellationRegistry, authorization);
    }

    @AfterEach
    void tearDown() {
        UserRequestContext.clear();
    }

    @Test
    void activeRunIsFollowedLiveWhenCursorIsAbsent() {
        cancellationRegistry.register(ACTIVE_RUN_ID, SESSION_ID);
        when(history.findRun(ACTIVE_RUN_ID)).thenReturn(Optional.of(
                run(ACTIVE_RUN_ID, SESSION_ID, "RUNNING", List.of(llmEvent(ACTIVE_RUN_ID, 1)))));

        SessionFollowTarget target = service.resolve(SESSION_ID, null);

        assertEquals(ACTIVE_RUN_ID, target.run().getRunId());
        assertTrue(target.live());
        verify(history, never()).findSession(any(), any(), anyBoolean());
    }

    @Test
    void recentRunIsReplayedWhenNoActiveRunExists() {
        RuntimeRunReplayDTO recent = run(OLD_RUN_ID, SESSION_ID, "COMPLETED",
                List.of(llmEvent(OLD_RUN_ID, 1), terminalEvent(OLD_RUN_ID, 2)));
        when(history.findSession(SESSION_ID, 1, false)).thenReturn(Optional.of(session(recent)));

        SessionFollowTarget target = service.resolve(SESSION_ID, null);

        assertEquals(OLD_RUN_ID, target.run().getRunId());
        assertFalse(target.live());
    }

    @Test
    void cursorFromAnotherRunFollowsThatRunInsteadOfMixingWithActiveRun() {
        cancellationRegistry.register(ACTIVE_RUN_ID, SESSION_ID);
        RuntimeRunReplayDTO old = run(OLD_RUN_ID, SESSION_ID, "COMPLETED", List.of(llmEvent(OLD_RUN_ID, 1)));
        when(history.findRun(OLD_RUN_ID)).thenReturn(Optional.of(old));

        SessionFollowTarget target = service.resolve(SESSION_ID, "history:" + OLD_RUN_ID + ":event-1");

        assertEquals(OLD_RUN_ID, target.run().getRunId());
        assertFalse(target.live());
        verify(history, never()).findRun(ACTIVE_RUN_ID);
    }

    @Test
    void cursorFromAnotherSessionIsIgnored() {
        cancellationRegistry.register(ACTIVE_RUN_ID, SESSION_ID);
        RuntimeRunReplayDTO foreignSessionRun = run(OLD_RUN_ID, OTHER_SESSION, "COMPLETED",
                List.of(llmEvent(OLD_RUN_ID, 1)));
        when(history.findRun(OLD_RUN_ID)).thenReturn(Optional.of(foreignSessionRun));
        when(history.findRun(ACTIVE_RUN_ID)).thenReturn(Optional.of(
                run(ACTIVE_RUN_ID, SESSION_ID, "RUNNING", List.of(llmEvent(ACTIVE_RUN_ID, 1)))));

        SessionFollowTarget target = service.resolve(SESSION_ID, "history:" + OLD_RUN_ID + ":event-1");

        assertEquals(ACTIVE_RUN_ID, target.run().getRunId());
        assertTrue(target.live());
    }

    @Test
    void crossUserOrMissingSessionReturns404BeforeResolvingRuns() {
        doThrow(new ResourceAccessDeniedException("RESOURCE_NOT_FOUND", "会话不存在或已被删除"))
                .when(authorization).requireSessionAccess(eq(SESSION_ID), any());

        assertThrows(ResourceAccessDeniedException.class, () -> service.resolve(SESSION_ID, null));
        verify(history, never()).findRun(anyString());
        verify(history, never()).findSession(any(), any(), anyBoolean());
    }

    @Test
    void noActiveRunAndNoRunsReturns404() {
        when(history.findSession(SESSION_ID, 1, false)).thenReturn(Optional.empty());

        assertThrows(ResourceAccessDeniedException.class, () -> service.resolve(SESSION_ID, null));
    }

    private static RuntimeRunReplayDTO run(String runId, String sessionId, String status,
                                           List<RuntimeHistoryEventDTO> events) {
        return new RuntimeRunReplayDTO(runId, sessionId, "request-" + runId, "agent-1", "task", status,
                Instant.parse("2026-12-01T08:00:00Z"), null, null, null, null, true, false, events);
    }

    private static RuntimeSessionHistoryDTO session(RuntimeRunReplayDTO run) {
        return new RuntimeSessionHistoryDTO(new RuntimeSessionSummaryDTO(run.getSessionId(), "title", "agent-1",
                "COMPLETED", "task", "done", 1, 1, 0, Instant.EPOCH, Instant.EPOCH, true),
                List.of(run), true, null, false);
    }

    private static RuntimeHistoryEventDTO llmEvent(String runId, long sequence) {
        return new RuntimeHistoryEventDTO("v1", "history:" + runId + ":event-" + sequence, sequence,
                RuntimeEventType.LLM_RESPONSE.name(), Instant.EPOCH, SESSION_ID, runId, "request-" + runId,
                "agent-1", new LlmResponsePayload("llm-" + sequence, (int) sequence, "model", "chat", "text"));
    }

    private static RuntimeHistoryEventDTO terminalEvent(String runId, long sequence) {
        return new RuntimeHistoryEventDTO("v1", "history:" + runId + ":completed", sequence,
                RuntimeEventType.RUN_COMPLETED.name(), Instant.EPOCH, SESSION_ID, runId, "request-" + runId,
                "agent-1", new com.flocier.domain.agent.runtime.event.RunCompletedPayload(
                        "COMPLETED", "done", List.of(), null));
    }
}
