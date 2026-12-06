package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.CompletedReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.LlmReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.ReplayEntryMetadata;
import com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeReplayProjection;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;
import java.util.List;

/** T-20261205-07：回放发出 LLM_REASONING，并兼容旧的无 reasoning/无 toolCallCount 数据。 */
public class RuntimeReplayReasoningTest {

    private final RuntimeReplayEventMapper mapper = new RuntimeReplayEventMapper();

    @Test
    public void shouldReplayReasoningThenResponseInSequence() {
        LlmReplayEntry entry = new LlmReplayEntry(metadata("llm-1", 2), "llm-1", 2,
                "test-model", "react_tool_ask", "先查看目录。", "需要确认文件。", 1);

        RuntimeReplayProjection projection = project(entry);
        List<RuntimeEvent> llmEvents = projection.getEvents().stream()
                .filter(event -> event.getEventType() == RuntimeEventType.LLM_REASONING
                        || event.getEventType() == RuntimeEventType.LLM_RESPONSE)
                .toList();

        Assert.assertEquals(2, llmEvents.size());
        Assert.assertEquals(1L, llmEvents.get(0).getSequence());
        Assert.assertEquals(RuntimeEventType.LLM_REASONING, llmEvents.get(0).getEventType());
        Assert.assertEquals("需要确认文件。",
                ((LlmResponsePayload) llmEvents.get(0).getPayload()).getText());
        Assert.assertEquals(2L, llmEvents.get(1).getSequence());
        Assert.assertEquals(RuntimeEventType.LLM_RESPONSE, llmEvents.get(1).getEventType());
        Assert.assertEquals(Integer.valueOf(1),
                ((LlmResponsePayload) llmEvents.get(1).getPayload()).getToolCallCount());
        Assert.assertNotEquals(llmEvents.get(0).getEventId(), llmEvents.get(1).getEventId());
    }

    @Test
    public void shouldNotReplayEmptyResponseForNewToolOnlyEntry() {
        LlmReplayEntry entry = new LlmReplayEntry(metadata("llm-2", 3), "llm-2", 3,
                "test-model", "react_tool_ask", null, "只需要调用工具。", 2);

        RuntimeReplayProjection projection = project(entry);
        List<RuntimeEvent> llmEvents = projection.getEvents().stream()
                .filter(event -> event.getEventType() == RuntimeEventType.LLM_REASONING
                        || event.getEventType() == RuntimeEventType.LLM_RESPONSE)
                .toList();

        Assert.assertEquals(1, llmEvents.size());
        Assert.assertEquals(RuntimeEventType.LLM_REASONING, llmEvents.get(0).getEventType());
        Assert.assertFalse(projection.isDataIncomplete());
    }

    @Test
    public void shouldKeepLegacyEmptyResponseAndMarkIncomplete() {
        LlmReplayEntry entry = new LlmReplayEntry(metadata("llm-3", 4), "llm-3", 4,
                "test-model", "summary", null);

        RuntimeReplayProjection projection = project(entry);
        List<RuntimeEvent> responses = projection.getEvents().stream()
                .filter(event -> event.getEventType() == RuntimeEventType.LLM_RESPONSE)
                .toList();

        Assert.assertEquals(1, responses.size());
        Assert.assertEquals("", ((LlmResponsePayload) responses.get(0).getPayload()).getText());
        Assert.assertNull(((LlmResponsePayload) responses.get(0).getPayload()).getToolCallCount());
        Assert.assertTrue(projection.isDataIncomplete());
    }

    private RuntimeReplayProjection project(LlmReplayEntry entry) {
        RunLedgerEntity run = RunLedgerEntity.builder()
                .runId("run-1").sessionId("session-1").requestId("req-1").agentId("agent-1")
                .status("COMPLETED").summary("done").startedAt(Instant.EPOCH)
                .finishedAt(Instant.EPOCH).build();
        RunReplayTimeline timeline = RunReplayTimeline.builder()
                .sessionId("session-1").runId("run-1")
                .entries(List.of(entry, new CompletedReplayEntry(metadata("completed", 9), "done", null)))
                .build();
        return mapper.project(run, timeline);
    }

    private ReplayEntryMetadata metadata(String id, int sequence) {
        return new ReplayEntryMetadata("llm:" + id, sequence, Instant.EPOCH, "run-1", false);
    }
}
