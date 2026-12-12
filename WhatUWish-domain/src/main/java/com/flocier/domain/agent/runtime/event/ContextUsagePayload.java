package com.flocier.domain.agent.runtime.event;

import lombok.Getter;

/**
 * 上下文占用快照（non-terminal）。
 *
 * <p>{@code promptTokens/completionTokens} 是 provider 实测值；网关未返回时为 null。
 * {@code used} 为当前请求实际占用（实测 promptTokens）；{@code maxTokens} 是模型显式配置的窗口，
 * 未配置时为 null（客户端隐藏百分比）；{@code source} 只允许 {@code measured}（有实测）或
 * {@code estimated}（显式估算）。</p>
 */
@Getter
public final class ContextUsagePayload implements RuntimeEventPayload {

    public static final String SOURCE_MEASURED = "measured";
    public static final String SOURCE_ESTIMATED = "estimated";

    public static final String CACHE_REPORTED = "REPORTED";
    public static final String CACHE_NOT_SUPPORTED = "NOT_SUPPORTED";
    public static final String CACHE_UNKNOWN = "UNKNOWN";

    private final Integer promptTokens;
    private final Integer completionTokens;
    private final Integer maxTokens;
    private final Integer used;
    private final String source;
    private final String cacheStatus;

    public ContextUsagePayload(Integer promptTokens, Integer completionTokens, Integer maxTokens,
                               Integer used, String source, String cacheStatus) {
        this.promptTokens = promptTokens;
        this.completionTokens = completionTokens;
        this.maxTokens = maxTokens;
        this.used = used;
        this.source = source;
        this.cacheStatus = cacheStatus;
    }
}
