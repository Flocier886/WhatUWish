package com.flocier.application.agent.runtimeevent.history.dto;

/**
 * Run 级上下文占用快照。
 *
 * <p>历史 Run 从 invocation 账本重建；没有实测 promptTokens 时为 null。
 * cacheStatus=NOT_SUPPORTED 表示网关未返回 cached tokens，客户端不得显示 0% 命中率。</p>
 */
public final class ContextUsageDTO {

    private final Integer promptTokens;
    private final Integer completionTokens;
    private final Integer maxTokens;
    private final Integer used;
    private final String source;
    private final String cacheStatus;

    public ContextUsageDTO(Integer promptTokens, Integer completionTokens, Integer maxTokens,
                           Integer used, String source, String cacheStatus) {
        this.promptTokens = promptTokens;
        this.completionTokens = completionTokens;
        this.maxTokens = maxTokens;
        this.used = used;
        this.source = source;
        this.cacheStatus = cacheStatus;
    }

    public Integer getPromptTokens() { return promptTokens; }
    public Integer getCompletionTokens() { return completionTokens; }
    public Integer getMaxTokens() { return maxTokens; }
    public Integer getUsed() { return used; }
    public String getSource() { return source; }
    public String getCacheStatus() { return cacheStatus; }
}
