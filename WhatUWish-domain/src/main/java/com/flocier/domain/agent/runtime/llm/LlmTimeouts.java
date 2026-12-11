package com.flocier.domain.agent.runtime.llm;

/**
 * 单次 LLM 调用的超时解析结果（秒）。
 *
 * <p>计算口径与拆分前完全一致：</p>
 * <ul>
 *     <li>{@code overallSeconds}：模型配置优先，否则取默认总超时；</li>
 *     <li>{@code connectSeconds}：模型配置优先，否则取默认建连超时，最短 1 秒；</li>
 *     <li>{@code readSeconds}：模型配置优先；默认读超时 {@code <= 0} 时回退到总超时；</li>
 *     <li>{@code requestSeconds = max(1, min(overallSeconds, readSeconds))}，同时约束本次调用总时长。</li>
 * </ul>
 */
public record LlmTimeouts(int overallSeconds, int connectSeconds, int readSeconds, int requestSeconds) {

    public static LlmTimeouts resolve(LlmModelConfig config,
                                      int defaultOverallSeconds,
                                      int defaultConnectSeconds,
                                      int defaultReadSeconds) {
        int overallSeconds = positiveOrDefault(config.getTimeoutSeconds(), defaultOverallSeconds);
        int connectSeconds = Math.max(1,
                positiveOrDefault(config.getConnectTimeoutSeconds(), defaultConnectSeconds));
        int readSeconds = positiveOrDefault(config.getReadTimeoutSeconds(),
                defaultReadSeconds > 0 ? defaultReadSeconds : overallSeconds);
        int requestSeconds = Math.max(1, Math.min(overallSeconds, readSeconds));
        return new LlmTimeouts(overallSeconds, connectSeconds, readSeconds, requestSeconds);
    }

    private static int positiveOrDefault(Integer value, int fallback) {
        return value != null && value > 0 ? value : fallback;
    }
}
