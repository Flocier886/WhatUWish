package com.flocier.application.agent.runtimeevent.history;

import com.alibaba.fastjson.JSON;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunSummaryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionRunsDTO;
import com.flocier.domain.agent.ledger.model.entity.LedgerRunQueryEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.ledger.service.ExecutionReplayService;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.types.auth.AuthenticatedUser;
import com.flocier.types.auth.UserRequestContext;
import com.flocier.types.auth.UserRole;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** T-20261212-153：会话 Run 摘要端点只读 Run 账本，不装配事件。 */
class RuntimeSessionRunSummaryTest {

    private static final String VIEWER_ID = "user-summary";
    private static final String OTHER_USER = "user-other";

    private final LedgerQueryService ledgerQuery = mock(LedgerQueryService.class);
    private final ExecutionReplayService replayService = mock(ExecutionReplayService.class);
    private final RuntimeHistoryReplayAssembler replayAssembler = mock(RuntimeHistoryReplayAssembler.class);
    private final RuntimeHistoryQueryService service =
            new RuntimeHistoryQueryService(ledgerQuery, replayService, replayAssembler);

    @BeforeEach
    void bindViewer() {
        UserRequestContext.bind(new AuthenticatedUser(VIEWER_ID, null, UserRole.USER));
    }

    @AfterEach
    void clearViewer() {
        UserRequestContext.clear();
    }

    @Test
    void summaryContainsContractFieldsWithoutEventsOrUsage() {
        when(ledgerQuery.querySession("s-1")).thenReturn(Optional.of(session("s-1", VIEWER_ID, "会话标题")));
        when(ledgerQuery.queryRuns(any(LedgerRunQueryEntity.class))).thenReturn(List.of(
                RunLedgerEntity.builder()
                        .runId("r-1").sessionId("s-1").requestId("req-1").agentId("react-runtime")
                        .status("SUCCESS").queryText("用户问题").summary("助手最终回答原文")
                        .startedAt(Instant.ofEpochSecond(10)).finishedAt(Instant.ofEpochSecond(20))
                        .supersededAt(Instant.ofEpochSecond(30)).supersededByRunId("r-2")
                        .build()));

        RuntimeSessionRunsDTO page = service.findSessionRunSummaries("s-1", null, null, false).orElseThrow();

        assertEquals("s-1", page.getSession().getSessionId());
        assertEquals("会话标题", page.getSession().getTitle());
        assertEquals(Instant.ofEpochSecond(5), page.getSession().getLastActiveAt());
        assertEquals(1, page.getRuns().size());
        RuntimeRunSummaryDTO run = page.getRuns().get(0);
        assertEquals("r-1", run.getRunId());
        assertEquals("s-1", run.getSessionId());
        assertEquals("req-1", run.getRequestId());
        assertEquals("react-runtime", run.getAgentId());
        assertEquals("用户问题", run.getTask());
        // SUCCESS 与旧详情一样归一为 COMPLETED。
        assertEquals("COMPLETED", run.getStatus());
        assertEquals(Instant.ofEpochSecond(10), run.getStartedAt());
        assertEquals(Instant.ofEpochSecond(20), run.getFinishedAt());
        assertEquals("助手最终回答原文", run.getSummary());
        assertNull(run.getError());
        assertTrue(run.isSuperseded());
        assertEquals("r-2", run.getSupersededByRunId());
        assertFalse(page.isHasMore());
        assertNull(page.getNextCursor());

        String json = JSON.toJSONString(page);
        assertFalse(json.contains("events"), "摘要响应体不得包含 events");
        assertFalse(json.contains("contextUsage"), "摘要响应体不得包含 contextUsage");
        assertFalse(json.contains("tokenSummary"), "摘要响应体不得包含 tokenSummary");

        // 一次 Run 查询，不逐 Run 查事件，也不查 invocation 明细。
        verify(ledgerQuery, times(1)).queryRuns(any(LedgerRunQueryEntity.class));
        verify(ledgerQuery, never()).queryLlmInvocationsByRunIds(any());
        verifyNoInteractions(replayService, replayAssembler);
    }

    @Test
    void failedRunExposesErrorShapeAndEmptySessionStaysOk() {
        when(ledgerQuery.querySession("s-failed")).thenReturn(Optional.of(session("s-failed", VIEWER_ID, null)));
        when(ledgerQuery.querySession("s-empty")).thenReturn(Optional.of(session("s-empty", VIEWER_ID, null)));
        when(ledgerQuery.queryRuns(any(LedgerRunQueryEntity.class))).thenAnswer(invocation -> {
            LedgerRunQueryEntity query = invocation.getArgument(0);
            if (!"s-failed".equals(query.getSessionId())) return List.of();
            return List.of(RunLedgerEntity.builder()
                    .runId("r-failed").sessionId("s-failed").requestId("req-f").agentId("react-runtime")
                    .status("FAILED").queryText("失败问题").errorCode("LLM_ERROR").errorMessage("模型不可用")
                    .startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH.plusSeconds(1))
                    .build());
        });

        RuntimeRunSummaryDTO failed = service.findSessionRunSummaries("s-failed", null, null, false)
                .orElseThrow().getRuns().get(0);
        assertEquals("FAILED", failed.getStatus());
        assertEquals("LLM_ERROR", failed.getError().getCode());
        assertEquals("模型不可用", failed.getError().getMessage());
        assertFalse(failed.isSuperseded());

        RuntimeSessionRunsDTO empty = service.findSessionRunSummaries("s-empty", null, null, false).orElseThrow();
        assertTrue(empty.getRuns().isEmpty());
        assertFalse(empty.isHasMore());
        assertNull(empty.getNextCursor());
        // 标题缺失时沿用现有回退文案，不暴露 latest query 之外的新字段。
        assertEquals("新建对话", empty.getSession().getTitle());
    }

    @Test
    void defaultsToActiveRunsAndHonorsIncludeSuperseded() {
        when(ledgerQuery.querySession("s-1")).thenReturn(Optional.of(session("s-1", VIEWER_ID, "标题")));
        when(ledgerQuery.queryRuns(any(LedgerRunQueryEntity.class))).thenReturn(List.of());

        service.findSessionRunSummaries("s-1", 10, null, false);
        service.findSessionRunSummaries("s-1", 10, null, true);

        ArgumentCaptor<LedgerRunQueryEntity> captor = ArgumentCaptor.forClass(LedgerRunQueryEntity.class);
        verify(ledgerQuery, times(2)).queryRuns(captor.capture());
        assertEquals(Boolean.FALSE, captor.getAllValues().get(0).getIncludeSuperseded());
        assertEquals(Boolean.TRUE, captor.getAllValues().get(1).getIncludeSuperseded());
        assertEquals(11, captor.getAllValues().get(0).getLimit());
    }

    @Test
    void cursorPaginationContinuesWithoutGapsAndMatchesRunOrder() {
        RunLedgerEntity newest = run("r-3", 30);
        RunLedgerEntity middle = run("r-2", 20);
        RunLedgerEntity oldest = run("r-1", 10);
        when(ledgerQuery.querySession("s-1")).thenReturn(Optional.of(session("s-1", VIEWER_ID, "标题")));
        when(ledgerQuery.queryRuns(any(LedgerRunQueryEntity.class))).thenAnswer(invocation -> {
            LedgerRunQueryEntity query = invocation.getArgument(0);
            return query.getAfterRunId() == null ? List.of(newest, middle, oldest) : List.of(oldest);
        });

        RuntimeSessionRunsDTO first = service.findSessionRunSummaries("s-1", 2, null, false).orElseThrow();

        assertEquals(List.of("r-3", "r-2"), first.getRuns().stream().map(RuntimeRunSummaryDTO::getRunId).toList());
        assertTrue(first.isHasMore());
        assertEquals(RuntimeHistoryCursor.encode(middle.getStartedAt(), middle.getRunId()), first.getNextCursor());

        RuntimeSessionRunsDTO second = service.findSessionRunSummaries("s-1", 2, first.getNextCursor(), false)
                .orElseThrow();

        assertEquals(List.of("r-1"), second.getRuns().stream().map(RuntimeRunSummaryDTO::getRunId).toList());
        assertFalse(second.isHasMore());
        assertNull(second.getNextCursor());

        ArgumentCaptor<LedgerRunQueryEntity> captor = ArgumentCaptor.forClass(LedgerRunQueryEntity.class);
        verify(ledgerQuery, times(2)).queryRuns(captor.capture());
        LedgerRunQueryEntity secondQuery = captor.getAllValues().get(1);
        assertEquals(middle.getStartedAt(), secondQuery.getAfterStartedAt());
        assertEquals(middle.getRunId(), secondQuery.getAfterRunId());
    }

    @Test
    void otherUsersSessionIsTreatedAsMissing() {
        when(ledgerQuery.querySession("s-other")).thenReturn(Optional.of(session("s-other", OTHER_USER, "他人会话")));

        assertTrue(service.findSessionRunSummaries("s-other", null, null, false).isEmpty());
        verify(ledgerQuery, never()).queryRuns(any());
    }

    @Test
    void adminCannotReadOtherUsersRunSummaries() {
        UserRequestContext.clear();
        UserRequestContext.bind(new AuthenticatedUser("admin", null, UserRole.ADMIN));
        when(ledgerQuery.querySession("s-other")).thenReturn(Optional.of(session("s-other", OTHER_USER, "他人会话")));

        assertTrue(service.findSessionRunSummaries("s-other", null, null, true).isEmpty());
        verify(ledgerQuery, never()).queryRuns(any());
    }

    @Test
    void invalidLimitFallsBackToExistingNormalizeRules() {
        when(ledgerQuery.querySession("s-1")).thenReturn(Optional.of(session("s-1", VIEWER_ID, "标题")));
        when(ledgerQuery.queryRuns(any(LedgerRunQueryEntity.class))).thenReturn(List.of());

        service.findSessionRunSummaries("s-1", 0, null, false);
        service.findSessionRunSummaries("s-1", -1, null, false);
        service.findSessionRunSummaries("s-1", 1000, null, false);
        service.findSessionRunSummaries("s-1", 7, null, false);

        ArgumentCaptor<LedgerRunQueryEntity> captor = ArgumentCaptor.forClass(LedgerRunQueryEntity.class);
        verify(ledgerQuery, times(4)).queryRuns(captor.capture());
        assertEquals(List.of(51, 51, 101, 8),
                captor.getAllValues().stream().map(LedgerRunQueryEntity::getLimit).toList());
    }

    private SessionLedgerEntity session(String sessionId, String userId, String title) {
        return SessionLedgerEntity.builder()
                .sessionId(sessionId)
                .userId(userId)
                .title(title)
                .startedAt(Instant.EPOCH)
                .lastActiveAt(Instant.ofEpochSecond(5))
                .build();
    }

    private RunLedgerEntity run(String runId, long startedEpochSecond) {
        return RunLedgerEntity.builder()
                .runId(runId).sessionId("s-1").userId(VIEWER_ID)
                .requestId("request-" + runId).agentId("react-runtime").status("COMPLETED")
                .startedAt(Instant.EPOCH.plusSeconds(startedEpochSecond))
                .finishedAt(Instant.EPOCH.plusSeconds(startedEpochSecond + 1))
                .build();
    }
}
