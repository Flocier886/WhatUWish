package com.flocier.application.agent.runtimeevent.history;

import com.flocier.domain.agent.runtime.event.ArtifactCreatedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeReplayProjection;
import com.flocier.domain.agent.runtime.event.ToolResultPayload;
import com.flocier.domain.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.ledger.model.replay.ArtifactReplayEntry;
import com.flocier.domain.ledger.model.replay.CompletedReplayEntry;
import com.flocier.domain.ledger.model.replay.FailedReplayEntry;
import com.flocier.domain.ledger.model.replay.LlmReplayEntry;
import com.flocier.domain.ledger.model.replay.ReplayEntryMetadata;
import com.flocier.domain.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.ledger.model.replay.ToolReplayEntry;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class RuntimeReplayEventMapperTest {

    private final RuntimeReplayEventMapper mapper = new RuntimeReplayEventMapper();

    @Test
    void failedRunHasOnlyFailedTerminalAndArtifactEntryCannotCarryStorageReference() {
        RunLedgerEntity run = run("FAILED", null);
        ArtifactReplayEntry artifact = new ArtifactReplayEntry(metadata("artifact:a-1", 1), null, "tool-1", "a-1",
                "report.md", "file", "text/markdown", 128L, "report", "visible", "tool-1");
        FailedReplayEntry failure = new FailedReplayEntry(metadata("failure:run-1", 2), null, "tool failed");
        CompletedReplayEntry completed = new CompletedReplayEntry(metadata("final:run-1", 3), "must be suppressed", "fallback");

        RuntimeReplayProjection projection = mapper.project(run, timeline(artifact, failure, completed));

        assertEquals(List.of(RuntimeEventType.ARTIFACT_CREATED, RuntimeEventType.RUN_FAILED),
                projection.events().stream().map(item -> item.eventType()).toList());
        ArtifactCreatedPayload payload = (ArtifactCreatedPayload) projection.events().get(0).payload();
        assertEquals("a-1", payload.reference());
        assertFalse(String.valueOf(payload).contains("storage"));
        assertFalse(String.valueOf(payload).contains("private-key"));
    }

    @Test
    void typedLlmAndToolEntriesPreserveKnownFieldsWithoutMapKeyParsing() {
        LlmReplayEntry llm = new LlmReplayEntry(metadata("llm:l-1", 1), "l-1", "gpt-test", "react", "I will use a tool.");
        ToolReplayEntry tool = new ToolReplayEntry(metadata("tool:t-1", 2), "l-1", "t-1", "call-1", 3,
                "web_fetch", "SUCCESS", "PERSISTED", "{\"url\":\"https://example.test\"}", "fetched", null, null);
        CompletedReplayEntry completed = new CompletedReplayEntry(metadata("final:run-1", 3), "done", "explicit");

        RuntimeReplayProjection projection = mapper.project(run("COMPLETED", "done"), timeline(llm, tool, completed));

        assertEquals(List.of(RuntimeEventType.LLM_RESPONSE, RuntimeEventType.TOOL_RESULT, RuntimeEventType.RUN_COMPLETED),
                projection.events().stream().map(item -> item.eventType()).toList());
        ToolResultPayload payload = (ToolResultPayload) projection.events().get(1).payload();
        assertEquals("call-1", payload.toolCallId());
        assertEquals(3, payload.stepNo());
        assertEquals("web_fetch", payload.toolName());
        assertEquals("fetched", payload.observation());
    }

    @Test
    void completedRunWithoutTerminalEntryReceivesSingleFallbackConclusion() {
        RuntimeReplayProjection projection = mapper.project(run("COMPLETED", "ledger summary"), timeline());

        assertEquals(1, projection.events().size());
        assertEquals(RuntimeEventType.RUN_COMPLETED, projection.events().get(0).eventType());
        assertTrue(projection.dataIncomplete());
    }

    private RunReplayTimeline timeline(com.flocier.domain.ledger.model.replay.ReplayTimelineEntry... entries) {
        return RunReplayTimeline.builder().runId("run-1").sessionId("session-1").entries(List.of(entries)).build();
    }

    private ReplayEntryMetadata metadata(String eventId, int sequence) {
        return new ReplayEntryMetadata(eventId, sequence, Instant.EPOCH, "run-1", false);
    }

    private RunLedgerEntity run(String status, String summary) {
        return RunLedgerEntity.builder().runId("run-1").sessionId("session-1").requestId("request-1")
                .agentId("react-runtime").status(status).summary(summary).startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).build();
    }
}
