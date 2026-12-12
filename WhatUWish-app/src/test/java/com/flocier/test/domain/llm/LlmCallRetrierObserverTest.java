package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.retry.LlmCallRetrier;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureClassification;
import com.flocier.domain.agent.runtime.llm.retry.LlmRetryPolicy;
import org.junit.Test;

import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

/**
 * LLM_RETRY 事件的数据来自 retrier 观测回调；attempt 与 master 同口径为“即将执行”的 1-based 序号。
 */
public class LlmCallRetrierObserverTest {

    @Test
    public void retryObserverReceivesUpcomingAttemptAndErrorCode() {
        LlmResolvedModel primary = model("primary");
        AtomicInteger calls = new AtomicInteger();
        AtomicInteger observedAttempt = new AtomicInteger();
        AtomicInteger observedMax = new AtomicInteger();
        AtomicReference<Long> observedDelay = new AtomicReference<>();
        AtomicReference<String> observedCode = new AtomicReference<>();
        AtomicReference<String> observedModel = new AtomicReference<>();

        LlmCallRetrier.Outcome<String> outcome = LlmCallRetrier.execute(
                "llm",
                List.of(primary),
                new LlmRetryPolicy(3, 0L, 1d, 0L, false),
                null,
                (model, attempt) -> {
                    if (calls.getAndIncrement() == 0) {
                        throw new LlmFailureClassifierTest.StatusFailure(429);
                    }
                    return "ok";
                },
                () -> true,
                (label, model, attempt, maxAttempts, delayMs, classification) -> {
                    observedAttempt.set(attempt);
                    observedMax.set(maxAttempts);
                    observedDelay.set(delayMs);
                    observedCode.set(errorCode(classification));
                    observedModel.set(model.getAlias());
                });

        assertEquals("ok", outcome.value());
        assertEquals(2, observedAttempt.get());
        assertEquals(3, observedMax.get());
        assertEquals(Long.valueOf(0L), observedDelay.get());
        assertEquals("LLM_RATE_LIMITED", observedCode.get());
        assertEquals("primary", observedModel.get());
    }

    @Test
    public void fallbackObserverReportsFirstAttemptOnNextModel() {
        LlmResolvedModel primary = model("primary");
        LlmResolvedModel backup = model("backup");
        AtomicReference<String> observedModel = new AtomicReference<>();
        AtomicInteger observedAttempt = new AtomicInteger();
        AtomicReference<String> observedCode = new AtomicReference<>();

        LlmCallRetrier.Outcome<String> outcome = LlmCallRetrier.execute(
                "llm",
                List.of(primary, backup),
                new LlmRetryPolicy(1, 0L, 1d, 0L, false),
                null,
                (model, attempt) -> {
                    if ("primary".equals(model.getAlias())) {
                        throw new LlmFailureClassifierTest.StatusFailure(503);
                    }
                    return "backup-ok";
                },
                () -> true,
                (label, model, attempt, maxAttempts, delayMs, classification) -> {
                    observedModel.set(model.getAlias());
                    observedAttempt.set(attempt);
                    observedCode.set(errorCode(classification));
                });

        assertEquals("backup-ok", outcome.value());
        assertEquals("backup", observedModel.get());
        assertEquals(1, observedAttempt.get());
        assertEquals("LLM_SERVER_ERROR", observedCode.get());
    }

    private String errorCode(LlmFailureClassification classification) {
        assertNotNull(classification);
        return classification.code().code();
    }

    private LlmResolvedModel model(String alias) {
        return LlmResolvedModel.builder()
                .alias(alias)
                .config(LlmModelConfig.builder()
                        .provider("openai")
                        .model(alias + "-model")
                        .baseUrl("https://example.com")
                        .build())
                .build();
    }
}
