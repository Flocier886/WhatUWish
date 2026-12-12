package com.flocier.test.domain.ledger;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.LlmReplayEntry;
import com.flocier.domain.agent.ledger.model.replay.ReplayEntryMetadata;
import com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeReplayProjection;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;
import java.util.List;

/**
 * T-20261212-157：LLM_REASONING 携带 nullable durationMs。
 *
 * <p>live 取 startedAt/finishedAt 差值；replay 取账本 latencyMs；缺失或负值保持 null；
 * LLM_RESPONSE 与旧构造不伪造耗时。</p>
 */
public class LlmReasoningDurationTest {

    private final RuntimeEventMapper liveMapper = new RuntimeEventMapper();
    private final RuntimeReplayEventMapper replayMapper = new RuntimeReplayEventMapper();

    @Test
    public void liveReasoningDurationEqualsFinishedMinusStarted() {
        Instant startedAt = Instant.parse("2026-12-12T10:00:00Z");
        LlmInvocationLedgerEntity invocation = invocation(startedAt, startedAt.plusMillis(12_345));

        RuntimeEventDraft draft = liveMapper.llmReasoning(invocation, "需要确认文件。");

        Assert.assertEquals(RuntimeEventType.LLM_REASONING, draft.getEventType());
        LlmResponsePayload payload = (LlmResponsePayload) draft.getPayload();
        Assert.assertEquals("llm_reasoning", payload.getScene());
        Assert.assertEquals(Long.valueOf(12_345L), payload.getDurationMs());
    }

    @Test
    public void liveReasoningMissingEitherTimestampKeepsDurationNull() {
        Instant startedAt = Instant.parse("2026-12-12T10:00:00Z");
        Assert.assertNull(durationOf(liveMapper.llmReasoning(invocation(startedAt, null), "思考")));
        Assert.assertNull(durationOf(liveMapper.llmReasoning(invocation(null, startedAt), "思考")));
        Assert.assertNull(durationOf(liveMapper.llmReasoning(invocation(null, null), "思考")));
    }

    @Test
    public void liveReasoningNegativeClockSkewKeepsDurationNull() {
        Instant finishedAt = Instant.parse("2026-12-12T10:00:00Z");
        LlmInvocationLedgerEntity invocation = invocation(finishedAt.plusMillis(500), finishedAt);

        Assert.assertNull(durationOf(liveMapper.llmReasoning(invocation, "思考")));
    }

    @Test
    public void liveResponseNeverCarriesFabricatedDuration() {
        Instant startedAt = Instant.parse("2026-12-12T10:00:00Z");
        LlmInvocationLedgerEntity invocation = invocation(startedAt, startedAt.plusMillis(12_345));

        LlmResponsePayload response = (LlmResponsePayload) liveMapper.llmResponse(invocation, "正文").getPayload();
        Assert.assertNull(response.getDurationMs());
        Assert.assertNull(response.getToolCallCount());

        LlmResponsePayload withToolCount =
                (LlmResponsePayload) liveMapper.llmResponse(invocation, "正文", 2).getPayload();
        Assert.assertNull(withToolCount.getDurationMs());
    }

    @Test
    public void replayReasoningUsesLedgerLatencyAndResponseDoesNot() {
        RuntimeReplayProjection projection = project(replayEntry(12_345L));

        RuntimeEvent reasoning = event(projection, RuntimeEventType.LLM_REASONING);
        RuntimeEvent response = event(projection, RuntimeEventType.LLM_RESPONSE);
        Assert.assertEquals(Long.valueOf(12_345L),
                ((LlmResponsePayload) reasoning.getPayload()).getDurationMs());
        Assert.assertNull(((LlmResponsePayload) response.getPayload()).getDurationMs());
    }

    @Test
    public void replayReasoningMissingLatencyKeepsDurationNull() {
        RuntimeReplayProjection projection = project(replayEntry(null));

        LlmResponsePayload reasoning = (LlmResponsePayload)
                event(projection, RuntimeEventType.LLM_REASONING).getPayload();
        Assert.assertNull(reasoning.getDurationMs());
    }

    @Test
    public void replayReasoningNegativeLatencyKeepsDurationNull() {
        RuntimeReplayProjection projection = project(replayEntry(-1L));

        LlmResponsePayload reasoning = (LlmResponsePayload)
                event(projection, RuntimeEventType.LLM_REASONING).getPayload();
        Assert.assertNull(reasoning.getDurationMs());
    }

    @Test
    public void legacyConstructorsKeepDurationNullAndPayloadRejectsNegative() {
        LlmResponsePayload five = new LlmResponsePayload("llm-1", 1, "m", "llm_reasoning", "text");
        LlmResponsePayload six = new LlmResponsePayload("llm-1", 1, "m", "llm_reasoning", "text", 2);
        LlmResponsePayload seven =
                new LlmResponsePayload("llm-1", 1, "m", "llm_reasoning", "text", 2, 500L);
        LlmResponsePayload negative =
                new LlmResponsePayload("llm-1", 1, "m", "llm_reasoning", "text", 2, -500L);

        Assert.assertNull(five.getDurationMs());
        Assert.assertNull(six.getDurationMs());
        Assert.assertEquals(Long.valueOf(500L), seven.getDurationMs());
        Assert.assertNull(negative.getDurationMs());

        JSONObject json = JSON.parseObject(JSON.toJSONString(seven));
        Assert.assertEquals(Long.valueOf(500L), json.getLong("durationMs"));
    }

    private Long durationOf(RuntimeEventDraft draft) {
        return ((LlmResponsePayload) draft.getPayload()).getDurationMs();
    }

    private RuntimeEvent event(RuntimeReplayProjection projection, RuntimeEventType type) {
        return projection.getEvents().stream()
                .filter(item -> item.getEventType() == type)
                .findFirst()
                .orElseThrow(() -> new AssertionError("missing event " + type));
    }

    private RuntimeReplayProjection project(LlmReplayEntry entry) {
        RunLedgerEntity run = RunLedgerEntity.builder()
                .runId("run-1").sessionId("session-1").requestId("req-1").agentId("agent-1")
                .status("COMPLETED").summary("done").startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH)
                .build();
        RunReplayTimeline timeline = RunReplayTimeline.builder()
                .sessionId("session-1").runId("run-1").entries(List.of(entry)).build();
        return replayMapper.project(run, timeline);
    }

    private LlmReplayEntry replayEntry(Long latencyMs) {
        return new LlmReplayEntry(new ReplayEntryMetadata("llm:llm-1", 1, Instant.EPOCH, "run-1", false),
                "llm-1", 2, "test-model", "react_tool_ask", "正文", "需要确认文件。", 1,
                "SUCCESS", null, null, latencyMs);
    }

    private LlmInvocationLedgerEntity invocation(Instant startedAt, Instant finishedAt) {
        return LlmInvocationLedgerEntity.builder()
                .llmInvocationId("llm-1").stepNo(2).model("test-model").scene("react_tool_ask")
                .sessionId("session-1").runId("run-1").requestId("request-1")
                .startedAt(startedAt).finishedAt(finishedAt)
                .build();
    }
}
