package com.flocier.application.agent.execute.inject;

import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.runtimeevent.history.RuntimeHistoryQueryService;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.domain.agent.runtime.agent.inject.RunInjectRegistry;
import com.flocier.types.auth.exception.ResourceAccessDeniedException;
import com.flocier.types.exception.BadRequestException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** 受理矩阵：RUNNING 入队、终态/无 worker new_run、取消中、HITL 等待、404、400。 */
class RunInjectServiceTest {

    private RuntimeHistoryQueryService history;
    private RunCancellationRegistry cancellations;
    private RunInjectRegistry injections;
    private RunInjectService service;

    @BeforeEach
    void setUp() {
        history = mock(RuntimeHistoryQueryService.class);
        cancellations = new RunCancellationRegistry();
        injections = new RunInjectRegistry();
        service = new RunInjectService(history, cancellations, injections);
    }

    @Test
    void runningOwnedRunWithLiveWorkerIsQueuedAndTrimmed() {
        runStatus("run-1", "RUNNING");
        cancellations.register("run-1");

        RunInjectResultDTO result = service.inject("run-1", "  先查官方文档  ");

        assertTrue(result.accepted());
        assertEquals("queued", result.mode());
        assertEquals("run-1", result.runId());
        assertNull(result.message());
        assertEquals(List.of("先查官方文档"), injections.drain("run-1"));
    }

    @Test
    void terminalRunIsRejectedAsNewRun() {
        for (String status : List.of("COMPLETED", "FAILED", "ERROR", "CANCELLED", "SUCCESS")) {
            runStatus("run-" + status, status);

            RunInjectResultDTO result = service.inject("run-" + status, "guidance");

            assertFalse(result.accepted());
            assertEquals("new_run", result.mode());
            assertEquals("当前运行已结束，请作为新消息发送", result.message());
            assertEquals(0, injections.pending("run-" + status));
        }
    }

    @Test
    void runningRunWithoutLiveWorkerIsRejectedAsNewRun() {
        runStatus("run-1", "RUNNING");

        RunInjectResultDTO result = service.inject("run-1", "guidance");

        assertFalse(result.accepted());
        assertEquals("new_run", result.mode());
        assertEquals(0, injections.pending("run-1"));
    }

    @Test
    void cancellingRunIsRejectedWithoutQueueing() {
        runStatus("run-1", "RUNNING");
        cancellations.register("run-1");
        cancellations.requestCancel("run-1");

        RunInjectResultDTO result = service.inject("run-1", "guidance");

        assertFalse(result.accepted());
        assertEquals("cancelling", result.mode());
        assertEquals("正在停止，未加入指导", result.message());
        assertEquals(0, injections.pending("run-1"));
    }

    @Test
    void waitingUserInputTakesPriorityOverOtherModes() {
        runStatus("run-1", "WAITING_USER_INPUT");

        RunInjectResultDTO result = service.inject("run-1", "guidance");

        assertFalse(result.accepted());
        assertEquals("waiting_user_input", result.mode());
        assertTrue(result.message().contains("等待你的回答"));
        assertEquals(0, injections.pending("run-1"));
    }

    @Test
    void unknownOrCrossUserRunIsHiddenAsNotFound() {
        when(history.findRun("run-other")).thenReturn(Optional.empty());

        assertThrows(ResourceAccessDeniedException.class,
                () -> service.inject("run-other", "guidance"));
        assertEquals(0, injections.pending("run-other"));
    }

    @Test
    void blankAndOversizedTextAreValidationErrors() {
        runStatus("run-1", "RUNNING");
        cancellations.register("run-1");

        BadRequestException empty = assertThrows(BadRequestException.class,
                () -> service.inject("run-1", "   \n\t "));
        BadRequestException tooLong = assertThrows(BadRequestException.class,
                () -> service.inject("run-1", "a".repeat(8001)));

        assertEquals("RUN_INJECT_TEXT_EMPTY", empty.getCode());
        assertEquals("RUN_INJECT_TEXT_TOO_LONG", tooLong.getCode());
        assertEquals(0, injections.pending("run-1"));
    }

    @Test
    void eightThousandCharactersAreAccepted() {
        runStatus("run-1", "RUNNING");
        cancellations.register("run-1");
        String text = "a".repeat(8000);

        RunInjectResultDTO result = service.inject("run-1", text);

        assertTrue(result.accepted());
        assertEquals(List.of(text), injections.drain("run-1"));
    }

    private void runStatus(String runId, String status) {
        when(history.findRun(runId)).thenReturn(Optional.of(new RuntimeRunReplayDTO(
                runId, "session-1", "request-1", "react-runtime", "task",
                status, null, null, null, null, null, false, false, List.of())));
    }
}
