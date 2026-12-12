package com.flocier.application.agent.runtimeevent.history;

import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.LlmReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.ReplayEntryMetadata;
import com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.agent.runtime.event.LlmFailedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeReplayProjection;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

class LlmFailedReplayEventMapperTest {

    @Test
    void failedInvocationProjectsLlmFailedWithErrorAndLatency() {
        Instant startedAt = Instant.parse("2026-12-12T00:00:00Z");
        RunLedgerEntity run = RunLedgerEntity.builder()
                .runId("run-1").sessionId("session-1").requestId("request-1").agentId("agent-1")
                .status("FAILED").startedAt(startedAt).finishedAt(startedAt.plusMillis(250))
                .errorCode("LLM_SERVER_ERROR").errorMessage("大模型服务暂时不可用，请稍后重试")
                .build();
        LlmReplayEntry failed = new LlmReplayEntry(
                new ReplayEntryMetadata("llm:inv-1", 1, startedAt.plusMillis(250), "run-1", false),
                "inv-1", 1, "gpt-4o-mini", "react_tool_ask", null, null, null,
                "FAILED", "LLM_SERVER_ERROR", "大模型服务暂时不可用，请稍后重试", 250L);
        RunReplayTimeline timeline = RunReplayTimeline.builder()
                .runId("run-1").sessionId("session-1").entries(List.of(failed)).build();

        RuntimeReplayProjection projection = new RuntimeReplayEventMapper().project(run, timeline);

        RuntimeEvent first = projection.getEvents().get(0);
        assertEquals(RuntimeEventType.LLM_FAILED, first.getEventType());
        LlmFailedPayload payload = (LlmFailedPayload) first.getPayload();
        assertEquals("inv-1", payload.getLlmInvocationId());
        assertEquals("FAILED", payload.getStatus());
        assertEquals("LLM_SERVER_ERROR", payload.getErrorCode());
        assertEquals(Long.valueOf(250L), payload.getLatencyMs());
        // 失败行不得伪造空正文的 LLM_RESPONSE。
        assertEquals(0L, projection.getEvents().stream()
                .filter(event -> event.getEventType() == RuntimeEventType.LLM_RESPONSE).count());
    }
}
