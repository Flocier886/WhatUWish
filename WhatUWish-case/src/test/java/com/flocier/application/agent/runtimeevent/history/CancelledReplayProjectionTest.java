package com.flocier.application.agent.runtimeevent.history;

import com.flocier.domain.agent.artifact.content.ArtifactContentStore;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.execution.ExecutionRunView;
import com.flocier.domain.agent.ledger.model.replay.CancelledReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.ReplayTimelineEntry;
import com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.agent.ledger.service.replay.ReplayProjector;
import com.flocier.domain.agent.ledger.service.replay.ToolReplayProjectorRegistry;
import com.flocier.domain.agent.ledger.service.replay.artifact.ArtifactReplayResolver;
import com.flocier.domain.agent.ledger.service.replay.artifact.ArtifactReplayResult;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** CANCELLED 账本只投影一个 cancel 终态条目，不复用 failed/final。 */
class CancelledReplayProjectionTest {

    private final ArtifactReplayResolver resolver = mock(ArtifactReplayResolver.class);
    private final ReplayProjector projector = new ReplayProjector(mock(ToolReplayProjectorRegistry.class),
            resolver, mock(ArtifactContentStore.class));

    @Test
    void cancelledRunProducesSingleCancelTerminalEntry() {
        when(resolver.resolve(any(), any(), any())).thenReturn(ArtifactReplayResult.builder()
                .fileList(List.of()).artifactRefs(List.of()).build());

        RunReplayTimeline timeline = projector.project(view("CANCELLED", "已完成 2 个工具调用", null));

        assertEquals(1, timeline.getEntries().size());
        ReplayTimelineEntry entry = timeline.getEntries().get(0);
        CancelledReplayEntry cancelled = assertInstanceOf(CancelledReplayEntry.class, entry);
        assertEquals("cancel:run-1", cancelled.getMetadata().getEventId());
        assertEquals("run-1", cancelled.getMetadata().getRunId());
        assertTrue(cancelled.getMessage().contains("已完成 2 个工具调用"));
    }

    @Test
    void cancelledRunFallsBackToFixedUserStopMessage() {
        when(resolver.resolve(any(), any(), any())).thenReturn(ArtifactReplayResult.builder()
                .fileList(List.of()).artifactRefs(List.of()).build());

        CancelledReplayEntry cancelled = (CancelledReplayEntry) projector
                .project(view("CANCELLED", null, null)).getEntries().get(0);

        assertEquals("运行已由用户停止", cancelled.getMessage());
    }

    private ExecutionRunView view(String status, String summary, String errorMessage) {
        return ExecutionRunView.builder()
                .run(RunLedgerEntity.builder().runId("run-1").sessionId("session-1").requestId("request-1")
                        .agentId("react-runtime").status(status).summary(summary).errorMessage(errorMessage)
                        .startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).build())
                .llmCycles(List.of())
                .orphanToolInvocations(List.of())
                .unassociatedArtifacts(List.of())
                .build();
    }
}
