package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.LlmRequest;
import com.flocier.domain.agent.runtime.llm.LlmResponse;
import com.flocier.domain.agent.runtime.llm.LlmUsage;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.Before;
import org.junit.Test;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

/**
 * T-20261208-26 S2a：成功/失败 invocation 都必须有真实 start/finish、latency 与 usage 明细。
 */
public class LlmObservabilityLedgerTest {

    private LedgerRecordingService service;

    @Before
    public void setUp() {
        service = new LedgerRecordingService(
                new InMemorySessionLedgerRepository(),
                new InMemoryRunLedgerRepository(),
                new InMemoryLlmInvocationLedgerRepository(),
                new InMemoryToolInvocationLedgerRepository(),
                new InMemoryArtifactLedgerRepository());
    }

    @Test
    public void successfulInvocationPersistsUsageDetailsAndRealLatency() {
        Instant startedAt = Instant.parse("2026-12-12T00:00:00Z");
        Instant finishedAt = startedAt.plusMillis(250);
        LlmResponse response = LlmResponse.builder()
                .model("gpt-4o-mini")
                .provider("openai")
                .text("ok")
                .finishReason("stop")
                .usage(LlmUsage.builder()
                        .promptTokens(10)
                        .completionTokens(20)
                        .totalTokens(30)
                        .cachedPromptTokens(4)
                        .promptAudioTokens(3)
                        .reasoningTokens(7)
                        .contextWindowTokens(128_000)
                        .build())
                .metadata(new LinkedHashMap<>(Map.of("systemFingerprint", "fp_abc")))
                .build();

        LlmInvocationLedgerEntity entity = service.recordLlmCall(
                request("call-success", startedAt, finishedAt), response);

        assertEquals("RECORDED", entity.getStatus());
        assertEquals(Long.valueOf(250), entity.getLatencyMs());
        assertEquals(startedAt, entity.getStartedAt());
        assertEquals(finishedAt, entity.getFinishedAt());
        assertEquals(Integer.valueOf(4), entity.getCachedPromptTokens());
        assertEquals(Integer.valueOf(3), entity.getPromptAudioTokens());
        assertEquals(Integer.valueOf(7), entity.getReasoningTokens());
        assertEquals(Integer.valueOf(128_000), entity.getMaxTokens());
        assertEquals("REPORTED", entity.getCacheStatus());
        assertEquals("fp_abc", entity.getSystemFingerprint());
        assertNull(entity.getPromptTextTokens());
        assertNull(entity.getCompletionTextTokens());
    }

    @Test
    public void gatewayWithoutCachedTokensIsNotSupportedNotZero() {
        LlmResponse response = LlmResponse.builder()
                .model("gpt-4o-mini")
                .provider("openai")
                .text("ok")
                .usage(LlmUsage.builder().promptTokens(10).completionTokens(20).totalTokens(30).build())
                .build();

        LlmInvocationLedgerEntity entity = service.recordLlmCall(
                request("call-no-cache", Instant.EPOCH, Instant.EPOCH.plusMillis(10)), response);

        assertEquals("NOT_SUPPORTED", entity.getCacheStatus());
        assertNull(entity.getCachedPromptTokens());
    }

    @Test
    public void failedInvocationStillPersistsRowWithErrorAndLatency() {
        Instant startedAt = Instant.parse("2026-12-12T00:00:00Z");
        Instant finishedAt = startedAt.plusMillis(500);

        LlmInvocationLedgerEntity entity = service.recordLlmCallFailure(
                request("call-failed", startedAt, finishedAt),
                "FAILED", "LLM_SERVER_ERROR", "大模型服务暂时不可用，请稍后重试");

        assertNotNull(entity);
        assertEquals("FAILED", entity.getStatus());
        // 失败行没有 response，必须回退请求模型，供 LLM_FAILED/检查器展示。
        assertEquals("gpt-4o-mini", entity.getModel());
        assertEquals("LLM_SERVER_ERROR", entity.getErrorCode());
        assertEquals("大模型服务暂时不可用，请稍后重试", entity.getErrorMessage());
        assertEquals(Long.valueOf(500), entity.getLatencyMs());
        assertEquals(startedAt, entity.getStartedAt());
        assertEquals(finishedAt, entity.getFinishedAt());
        assertNull(entity.getInputTokens());
        assertEquals("UNKNOWN", entity.getCacheStatus());
    }

    private LlmRequest request(String llmCallId, Instant startedAt, Instant finishedAt) {
        Map<String, Object> attributes = new LinkedHashMap<>();
        attributes.put("requestId", "request-" + llmCallId);
        attributes.put("sessionId", "session-observe");
        attributes.put("runId", "run-observe");
        attributes.put("traceId", "trace-observe");
        attributes.put("agentId", "react-agent");
        attributes.put("scene", "react_tool_ask");
        attributes.put("step", 1);
        attributes.put("llmCallId", llmCallId);
        attributes.put(LedgerRecordingService.ATTR_LEDGER_STARTED_AT, startedAt.toString());
        attributes.put(LedgerRecordingService.ATTR_LEDGER_FINISHED_AT, finishedAt.toString());
        return LlmRequest.builder()
                .model("gpt-4o-mini")
                .messages(List.of(LlmMessage.builder()
                        .role(LlmMessageRole.USER)
                        .content("hello")
                        .build()))
                .attributes(attributes)
                .build();
    }
}
