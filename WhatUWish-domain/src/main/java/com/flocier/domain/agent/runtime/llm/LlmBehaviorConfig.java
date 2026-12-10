package com.flocier.domain.agent.runtime.llm;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * LLM 运行时行为配置。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class LlmBehaviorConfig {

    /**
     * 是否提取 usage 信息。
     */
    @Builder.Default
    private Boolean extractUsage = Boolean.TRUE;

    /**
     * 是否打印原始响应。
     */
    @Builder.Default
    private Boolean logRawResponse = Boolean.FALSE;

    /**
     * 是否启用主模型耗尽后的备用模型链。只有同时配置了模型级 fallbackModels 才生效。
     */
    @Builder.Default
    private Boolean enableFallback = Boolean.FALSE;

    /**
     * 同一模型上的额外重试次数（不含首次调用）；默认 2，即最多 3 次尝试。
     */
    @Builder.Default
    private Integer maxRetries = 2;

    /**
     * 首次退避基准（毫秒）。
     */
    @Builder.Default
    private Long retryBaseDelayMs = 500L;

    /**
     * 指数退避倍数。
     */
    @Builder.Default
    private Double retryBackoffFactor = 2.0d;

    /**
     * 单次退避上限（毫秒）。
     */
    @Builder.Default
    private Long retryMaxDelayMs = 5000L;

    /**
     * 是否在退避上加入抖动。
     */
    @Builder.Default
    private Boolean retryJitter = Boolean.TRUE;
}
