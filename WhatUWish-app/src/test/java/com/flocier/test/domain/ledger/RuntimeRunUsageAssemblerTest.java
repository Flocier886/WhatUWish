package com.flocier.test.domain.ledger;

import com.flocier.application.agent.runtimeevent.history.RuntimeRunUsageAssembler;
import com.flocier.application.agent.runtimeevent.history.dto.ContextUsageDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RunTokenSummaryDTO;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import org.junit.Test;

import java.time.Instant;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

/**
 * S2a 回放重建：contextUsage 取最后一次实测调用；tokenSummary 只汇总已持久化字段。
 */
public class RuntimeRunUsageAssemblerTest {

    @Test
    public void rebuildsContextUsageFromLastMeasuredInvocation() {
        LlmInvocationLedgerEntity first = invocation("inv-1", 10, 5, 15, null, "RECORDED",
                Instant.parse("2026-12-12T00:00:00Z"));
        LlmInvocationLedgerEntity second = invocation("inv-2", 20, 8, 28, 4, "RECORDED",
                Instant.parse("2026-12-12T00:00:10Z"));

        ContextUsageDTO usage = RuntimeRunUsageAssembler.contextUsage(List.of(first, second));

        assertEquals(Integer.valueOf(20), usage.getPromptTokens());
        assertEquals(Integer.valueOf(8), usage.getCompletionTokens());
        assertEquals(Integer.valueOf(100_000), usage.getMaxTokens());
        assertEquals(Integer.valueOf(20), usage.getUsed());
        assertEquals("measured", usage.getSource());
        assertEquals("REPORTED", usage.getCacheStatus());
    }

    @Test
    public void missingCachedTokensIsNotSupported() {
        List<LlmInvocationLedgerEntity> invocations = List.of(
                invocation("inv-1", 10, 5, 15, null, "RECORDED", Instant.EPOCH));

        ContextUsageDTO usage = RuntimeRunUsageAssembler.contextUsage(invocations);
        RunTokenSummaryDTO summary = RuntimeRunUsageAssembler.tokenSummary(invocations);

        assertEquals("NOT_SUPPORTED", usage.getCacheStatus());
        assertNull(summary.getCachedPromptTokens());
    }

    @Test
    public void tokenSummarySumsUsageAndCountsFailedSteps() {
        LlmInvocationLedgerEntity first = invocation("inv-1", 10, 5, 15, null, "RECORDED",
                Instant.parse("2026-12-12T00:00:00Z"));
        LlmInvocationLedgerEntity second = invocation("inv-2", 20, 8, 28, 4, "RECORDED",
                Instant.parse("2026-12-12T00:00:10Z"));
        LlmInvocationLedgerEntity failed = LlmInvocationLedgerEntity.builder()
                .llmInvocationId("inv-3").runId("run-1").status("FAILED")
                .latencyMs(120L).startedAt(Instant.parse("2026-12-12T00:00:20Z"))
                .finishedAt(Instant.parse("2026-12-12T00:00:20.120Z")).build();

        RunTokenSummaryDTO summary = RuntimeRunUsageAssembler.tokenSummary(List.of(first, second, failed));

        assertEquals(Integer.valueOf(30), summary.getPromptTokens());
        assertEquals(Integer.valueOf(13), summary.getCompletionTokens());
        assertEquals(Integer.valueOf(43), summary.getTotalTokens());
        assertEquals(Integer.valueOf(4), summary.getCachedPromptTokens());
        assertEquals(3, summary.getInvocationCount());
        assertEquals(1, summary.getFailedInvocationCount());
    }

    @Test
    public void noInvocationsYieldsNullViews() {
        assertNull(RuntimeRunUsageAssembler.contextUsage(List.of()));
        assertNull(RuntimeRunUsageAssembler.tokenSummary(List.of()));
    }

    private LlmInvocationLedgerEntity invocation(String id, Integer prompt, Integer completion, Integer total,
                                                 Integer cached, String status, Instant startedAt) {
        return LlmInvocationLedgerEntity.builder()
                .llmInvocationId(id)
                .runId("run-1")
                .inputTokens(prompt)
                .outputTokens(completion)
                .totalTokens(total)
                .cachedPromptTokens(cached)
                .maxTokens(100_000)
                .status(status)
                .startedAt(startedAt)
                .finishedAt(startedAt.plusMillis(10))
                .build();
    }
}
