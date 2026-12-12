package com.flocier.application.agent.runtimeevent.history.dto;

/**
 * Run 级 token 汇总，来自 LLM invocation 账本聚合。
 *
 * <p>没有任何 usage 时 token 字段为 null，不写 0；failedInvocationCount 统计
 * FAILED/CANCELLED 的模型步骤。</p>
 */
public final class RunTokenSummaryDTO {

    private final Integer promptTokens;
    private final Integer completionTokens;
    private final Integer totalTokens;
    private final Integer cachedPromptTokens;
    private final int invocationCount;
    private final int failedInvocationCount;

    public RunTokenSummaryDTO(Integer promptTokens, Integer completionTokens, Integer totalTokens,
                              Integer cachedPromptTokens, int invocationCount, int failedInvocationCount) {
        this.promptTokens = promptTokens;
        this.completionTokens = completionTokens;
        this.totalTokens = totalTokens;
        this.cachedPromptTokens = cachedPromptTokens;
        this.invocationCount = invocationCount;
        this.failedInvocationCount = failedInvocationCount;
    }

    public Integer getPromptTokens() { return promptTokens; }
    public Integer getCompletionTokens() { return completionTokens; }
    public Integer getTotalTokens() { return totalTokens; }
    public Integer getCachedPromptTokens() { return cachedPromptTokens; }
    public int getInvocationCount() { return invocationCount; }
    public int getFailedInvocationCount() { return failedInvocationCount; }
}
