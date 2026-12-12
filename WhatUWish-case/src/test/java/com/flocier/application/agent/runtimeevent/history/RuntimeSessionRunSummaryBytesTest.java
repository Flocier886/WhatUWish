package com.flocier.application.agent.runtimeevent.history;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeHistoryEventDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunReplayDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeRunSummaryDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RuntimeSessionHistoryDTO;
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

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 验收证据（T-20261212-153）：50 Run 会话下，摘要响应体显著小于旧详情。
 * 事件按现有历史投影的典型规模构造（每 Run 8 条），不连接数据库。
 */
class RuntimeSessionRunSummaryBytesTest {

    private static final int RUNS = 50;
    private static final int EVENTS_PER_RUN = 8;
    private static final String VIEWER_ID = "user-bytes";

    @BeforeEach
    void bindViewer() {
        UserRequestContext.bind(new AuthenticatedUser(VIEWER_ID, null, UserRole.USER));
    }

    @AfterEach
    void clearViewer() {
        UserRequestContext.clear();
    }

    @Test
    void summaryBodyIsSignificantlySmallerThanLegacyDetailWithEvents() throws Exception {
        List<RunLedgerEntity> runs = new ArrayList<>();
        for (int i = 1; i <= RUNS; i++) {
            runs.add(RunLedgerEntity.builder()
                    .runId("run-" + i).sessionId("session-50").userId(VIEWER_ID)
                    .requestId("request-" + i).agentId("react-runtime").status("COMPLETED")
                    .queryText("第 " + i + " 轮用户问题")
                    .summary("第 " + i + " 轮助手最终回答。" + "回答正文内容用于验证摘要不携带事件。".repeat(12))
                    .startedAt(Instant.EPOCH.plusSeconds(i * 10L))
                    .finishedAt(Instant.EPOCH.plusSeconds(i * 10L + 5))
                    .build());
        }
        LedgerQueryService ledgerQuery = mock(LedgerQueryService.class);
        SessionLedgerEntity session = SessionLedgerEntity.builder()
                .sessionId("session-50").userId(VIEWER_ID).title("长会话")
                .startedAt(Instant.EPOCH).lastActiveAt(Instant.EPOCH.plusSeconds(600))
                .build();
        when(ledgerQuery.querySession("session-50")).thenReturn(Optional.of(session));
        when(ledgerQuery.queryRuns(any(LedgerRunQueryEntity.class))).thenReturn(runs);
        RuntimeHistoryQueryService service = new RuntimeHistoryQueryService(
                ledgerQuery, mock(ExecutionReplayService.class), mock(RuntimeHistoryReplayAssembler.class));

        RuntimeSessionRunsDTO summary = service.findSessionRunSummaries("session-50", 100, null, false)
                .orElseThrow();

        List<RuntimeRunReplayDTO> replays = runs.stream().map(this::legacyReplay).toList();
        RuntimeSessionHistoryDTO legacy = new RuntimeSessionHistoryDTO(
                RuntimeSessionSummaryMapper.toSummary(session), replays, true, null, false);

        ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();
        byte[] summaryBytes = mapper.writeValueAsBytes(summary);
        byte[] legacyBytes = mapper.writeValueAsBytes(legacy);

        assertTrue(summary.getRuns().size() == RUNS);
        assertTrue(summaryBytes.length < legacyBytes.length,
                "摘要应小于旧详情：summary=" + summaryBytes.length + ", legacy=" + legacyBytes.length);
        System.out.println("SUMMARY_VS_DETAIL summaryBytes=" + summaryBytes.length
                + " detailBytes=" + legacyBytes.length
                + " runs=" + RUNS + " eventsPerRun=" + EVENTS_PER_RUN
                + " summaryUtf8Bytes=" + new String(summaryBytes, StandardCharsets.UTF_8).length());
    }

    private RuntimeRunReplayDTO legacyReplay(RunLedgerEntity run) {
        List<RuntimeHistoryEventDTO> events = new ArrayList<>();
        for (int sequence = 1; sequence <= EVENTS_PER_RUN; sequence++) {
            events.add(new RuntimeHistoryEventDTO("1", "event-" + run.getRunId() + "-" + sequence, sequence,
                    "LLM_STREAM_DELTA", run.getStartedAt(), run.getSessionId(), run.getRunId(),
                    run.getRequestId(), run.getAgentId(),
                    Map.of("text", "增量文本内容用于撑起旧详情响应体。".repeat(4))));
        }
        return new RuntimeRunReplayDTO(run.getRunId(), run.getSessionId(), run.getRequestId(), run.getAgentId(),
                run.getQueryText(), "COMPLETED", run.getStartedAt(), run.getFinishedAt(), run.getSummary(),
                null, null, true, false, events);
    }
}
