package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.model.entity.LedgerRunView;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.Test;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * T-20261211-126：run-view 的 LLM 调用行必须如实透出 provider/model/tokens/latency。
 *
 * <p>使用 in-memory ledger fixture，不连接真实 MySQL。</p>
 */
public class LedgerQueryRunViewObservabilityTest {

    @Test
    public void shouldReturnLlmInvocationProviderModelTokensAndLatencyInStartOrder() {
        InMemorySessionLedgerRepository sessions = new InMemorySessionLedgerRepository();
        InMemoryRunLedgerRepository runs = new InMemoryRunLedgerRepository();
        InMemoryLlmInvocationLedgerRepository llmInvocations = new InMemoryLlmInvocationLedgerRepository();
        LedgerQueryService service = new LedgerQueryService(
                sessions,
                runs,
                llmInvocations,
                new InMemoryToolInvocationLedgerRepository(),
                new InMemoryArtifactLedgerRepository());

        sessions.save(SessionLedgerEntity.builder().sessionId("session-1").build());
        runs.save(RunLedgerEntity.builder().runId("run-1").sessionId("session-1").build());
        LlmInvocationLedgerEntity first = llmInvocation("llm-1", 1, "magpie-workbuddy",
                "auto/deepseek-v4.1-flash", 120, 30, 150, 842L,
                Instant.parse("2026-12-11T10:00:00Z"));
        LlmInvocationLedgerEntity second = llmInvocation("llm-2", 2, "default-openai",
                "gpt-6-sol", 90, 12, 102, 315L,
                Instant.parse("2026-12-11T10:00:01Z"));
        // 故意乱序写入，验证查询按 startedAt 升序返回。
        llmInvocations.save(second);
        llmInvocations.save(first);

        Optional<LedgerRunView> result = service.queryRunView("run-1");

        assertTrue(result.isPresent());
        assertEquals("run-1", result.get().getRun().getRunId());
        assertEquals(2, result.get().getLlmInvocations().size());
        assertEquals(List.of("llm-1", "llm-2"), result.get().getLlmInvocations().stream()
                .map(LlmInvocationLedgerEntity::getLlmInvocationId).toList());

        LlmInvocationLedgerEntity firstRow = result.get().getLlmInvocations().get(0);
        assertEquals("magpie-workbuddy", firstRow.getProvider());
        assertEquals("auto/deepseek-v4.1-flash", firstRow.getModel());
        assertEquals(Integer.valueOf(120), firstRow.getInputTokens());
        assertEquals(Integer.valueOf(30), firstRow.getOutputTokens());
        assertEquals(Integer.valueOf(150), firstRow.getTotalTokens());
        assertEquals(Long.valueOf(842L), firstRow.getLatencyMs());
        assertEquals("success", firstRow.getStatus());
        assertEquals(Integer.valueOf(1), firstRow.getStepNo());

        LlmInvocationLedgerEntity secondRow = result.get().getLlmInvocations().get(1);
        assertEquals("default-openai", secondRow.getProvider());
        assertEquals("gpt-6-sol", secondRow.getModel());
        assertEquals(Integer.valueOf(90), secondRow.getInputTokens());
        assertEquals(Integer.valueOf(12), secondRow.getOutputTokens());
        assertEquals(Integer.valueOf(102), secondRow.getTotalTokens());
        assertEquals(Long.valueOf(315L), secondRow.getLatencyMs());

        assertFalse(service.queryRunView("missing-run").isPresent());
    }

    private static LlmInvocationLedgerEntity llmInvocation(String id, int stepNo, String provider,
                                                           String model, int inputTokens, int outputTokens,
                                                           int totalTokens, long latencyMs, Instant startedAt) {
        return LlmInvocationLedgerEntity.builder()
                .llmInvocationId(id)
                .runId("run-1")
                .sessionId("session-1")
                .stepNo(stepNo)
                .provider(provider)
                .model(model)
                .inputTokens(inputTokens)
                .outputTokens(outputTokens)
                .totalTokens(totalTokens)
                .latencyMs(latencyMs)
                .status("success")
                .startedAt(startedAt)
                .finishedAt(startedAt.plusMillis(latencyMs))
                .build();
    }
}
