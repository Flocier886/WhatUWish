package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmTimeouts;
import org.junit.Test;

import static org.junit.Assert.assertEquals;

/**
 * T-20261211-121：LLM 超时解析口径保持不变。
 */
public class LlmTimeoutsTest {

    private static final int DEFAULT_OVERALL = 600;
    private static final int DEFAULT_CONNECT = 10;
    private static final int DEFAULT_READ = 0;

    @Test
    public void shouldFallbackToDefaultsWhenConfigHasNoTimeouts() {
        LlmTimeouts timeouts = LlmTimeouts.resolve(LlmModelConfig.builder().build(),
                DEFAULT_OVERALL, DEFAULT_CONNECT, DEFAULT_READ);

        assertEquals(600, timeouts.overallSeconds());
        assertEquals(10, timeouts.connectSeconds());
        assertEquals(600, timeouts.readSeconds());
        assertEquals(600, timeouts.requestSeconds());
    }

    @Test
    public void shouldFallbackToOverallWhenReadTimeoutIsNotPositive() {
        LlmTimeouts zeroRead = LlmTimeouts.resolve(LlmModelConfig.builder()
                        .timeoutSeconds(120)
                        .readTimeoutSeconds(0)
                        .build(),
                DEFAULT_OVERALL, DEFAULT_CONNECT, DEFAULT_READ);
        LlmTimeouts negativeRead = LlmTimeouts.resolve(LlmModelConfig.builder()
                        .timeoutSeconds(120)
                        .readTimeoutSeconds(-5)
                        .build(),
                DEFAULT_OVERALL, DEFAULT_CONNECT, DEFAULT_READ);

        assertEquals(120, zeroRead.readSeconds());
        assertEquals(120, zeroRead.requestSeconds());
        assertEquals(120, negativeRead.readSeconds());
        assertEquals(120, negativeRead.requestSeconds());
    }

    @Test
    public void requestSecondsShouldBeMinimumOfOverallAndRead() {
        LlmTimeouts readShorter = LlmTimeouts.resolve(LlmModelConfig.builder()
                        .timeoutSeconds(120)
                        .readTimeoutSeconds(30)
                        .build(),
                DEFAULT_OVERALL, DEFAULT_CONNECT, DEFAULT_READ);
        LlmTimeouts overallShorter = LlmTimeouts.resolve(LlmModelConfig.builder()
                        .timeoutSeconds(30)
                        .readTimeoutSeconds(120)
                        .build(),
                DEFAULT_OVERALL, DEFAULT_CONNECT, DEFAULT_READ);

        assertEquals(30, readShorter.requestSeconds());
        assertEquals(30, overallShorter.requestSeconds());
    }

    @Test
    public void connectSecondsShouldNeverBeBelowOneSecond() {
        LlmTimeouts fallbackZero = LlmTimeouts.resolve(LlmModelConfig.builder().build(),
                DEFAULT_OVERALL, 0, DEFAULT_READ);
        LlmTimeouts configuredNegative = LlmTimeouts.resolve(LlmModelConfig.builder()
                        .connectTimeoutSeconds(-3)
                        .build(),
                DEFAULT_OVERALL, 0, DEFAULT_READ);

        assertEquals(1, fallbackZero.connectSeconds());
        assertEquals(1, configuredNegative.connectSeconds());
    }

    @Test
    public void shouldPreferConfiguredValuesAndPositiveDefaultRead() {
        LlmTimeouts timeouts = LlmTimeouts.resolve(LlmModelConfig.builder()
                        .timeoutSeconds(90)
                        .connectTimeoutSeconds(5)
                        .readTimeoutSeconds(45)
                        .build(),
                DEFAULT_OVERALL, DEFAULT_CONNECT, 15);

        assertEquals(90, timeouts.overallSeconds());
        assertEquals(5, timeouts.connectSeconds());
        assertEquals(45, timeouts.readSeconds());
        assertEquals(45, timeouts.requestSeconds());

        LlmTimeouts defaultRead = LlmTimeouts.resolve(LlmModelConfig.builder()
                        .timeoutSeconds(90)
                        .build(),
                DEFAULT_OVERALL, DEFAULT_CONNECT, 15);
        assertEquals(15, defaultRead.readSeconds());
        assertEquals(15, defaultRead.requestSeconds());
    }
}
