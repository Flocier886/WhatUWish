package com.flocier.domain.agent.runtime.memory.working;

/**
 * 工作记忆压缩预算。默认值与 master {@code CompactionBudget} 对齐。
 *
 * <p>threshold 按模型窗口百分比触发：小窗口抬到 75%，64k 地板顶出窗口时改用 85% 窗口。
 * 这是本地粗估口径，不读取 provider usage。</p>
 */
public record WorkingMemoryCompactionBudget(
        int contextWindow,
        double thresholdPercent,
        int keepMinTokens,
        int keepMinTextMessages,
        int keepMaxTokens,
        double summaryTargetRatio,
        int protectFirstN,
        int protectLastN,
        int contentMaxChars,
        int contentHeadChars,
        int contentTailChars,
        int summaryInputMaxChars,
        int summarizerTimeoutSeconds,
        int microKeepRecentToolResults,
        int microToolResultMaxChars,
        int maxConsecutiveFailures,
        double temperature) {

    public static final int DEFAULT_CONTEXT_WINDOW = 100_000;
    public static final double DEFAULT_THRESHOLD_PERCENT = 0.50d;
    public static final int DEFAULT_KEEP_MIN_TOKENS = 10_000;
    public static final int DEFAULT_KEEP_MIN_TEXT_MESSAGES = 5;
    public static final int DEFAULT_KEEP_MAX_TOKENS = 40_000;
    public static final double DEFAULT_SUMMARY_TARGET_RATIO = 0.20d;
    public static final int DEFAULT_PROTECT_FIRST_N = 3;
    public static final int DEFAULT_PROTECT_LAST_N = 8;
    public static final int DEFAULT_CONTENT_MAX_CHARS = 6_000;
    public static final int DEFAULT_CONTENT_HEAD_CHARS = 4_000;
    public static final int DEFAULT_CONTENT_TAIL_CHARS = 1_500;
    public static final int DEFAULT_SUMMARY_INPUT_MAX_CHARS = 160_000;
    public static final int DEFAULT_SUMMARIZER_TIMEOUT_SECONDS = 120;
    public static final int DEFAULT_MICRO_KEEP_RECENT_TOOL_RESULTS = 5;
    public static final int DEFAULT_MICRO_TOOL_RESULT_MAX_CHARS = 8_000;
    public static final int DEFAULT_MAX_CONSECUTIVE_FAILURES = 3;
    public static final double DEFAULT_TEMPERATURE = 0.2d;

    public static final int SMALL_CTX_WINDOW_LIMIT = 512_000;
    public static final double SMALL_CTX_THRESHOLD_PERCENT = 0.75d;
    public static final int MINIMUM_THRESHOLD_TOKENS = 64_000;
    public static final double MIN_CTX_TRIGGER_RATIO = 0.85d;

    public static WorkingMemoryCompactionBudget defaults() {
        return new WorkingMemoryCompactionBudget(
                DEFAULT_CONTEXT_WINDOW,
                DEFAULT_THRESHOLD_PERCENT,
                DEFAULT_KEEP_MIN_TOKENS,
                DEFAULT_KEEP_MIN_TEXT_MESSAGES,
                DEFAULT_KEEP_MAX_TOKENS,
                DEFAULT_SUMMARY_TARGET_RATIO,
                DEFAULT_PROTECT_FIRST_N,
                DEFAULT_PROTECT_LAST_N,
                DEFAULT_CONTENT_MAX_CHARS,
                DEFAULT_CONTENT_HEAD_CHARS,
                DEFAULT_CONTENT_TAIL_CHARS,
                DEFAULT_SUMMARY_INPUT_MAX_CHARS,
                DEFAULT_SUMMARIZER_TIMEOUT_SECONDS,
                DEFAULT_MICRO_KEEP_RECENT_TOOL_RESULTS,
                DEFAULT_MICRO_TOOL_RESULT_MAX_CHARS,
                DEFAULT_MAX_CONSECUTIVE_FAILURES,
                DEFAULT_TEMPERATURE);
    }

    /** 与 master 一致：按窗口百分比触发，小窗口抬比例，64k 地板，地板顶出时用 85% 窗口。 */
    public int threshold() {
        int window = Math.max(contextWindow, 0);
        if (window <= 0) return 1;
        double percent = thresholdPercent > 0 ? thresholdPercent : DEFAULT_THRESHOLD_PERCENT;
        if (window < SMALL_CTX_WINDOW_LIMIT) {
            percent = Math.max(percent, SMALL_CTX_THRESHOLD_PERCENT);
        }
        int floored = Math.max((int) (window * percent), MINIMUM_THRESHOLD_TOKENS);
        if (floored >= window) {
            return Math.max(1, Math.min((int) (window * MIN_CTX_TRIGGER_RATIO), window - 1));
        }
        return floored;
    }

    /** 旧 {@code split(messages, keepMinTokens, keepMinTextMessages)} 的兼容入口。 */
    public WorkingMemoryCompactionBudget withKeepMinimums(int minTokens, int minTextMessages) {
        return new WorkingMemoryCompactionBudget(contextWindow, thresholdPercent,
                Math.max(0, minTokens), Math.max(0, minTextMessages), keepMaxTokens,
                summaryTargetRatio, protectFirstN, protectLastN, contentMaxChars, contentHeadChars,
                contentTailChars, summaryInputMaxChars, summarizerTimeoutSeconds,
                microKeepRecentToolResults, microToolResultMaxChars, maxConsecutiveFailures, temperature);
    }

    /** 测试与场景化配置使用的窗口覆盖。 */
    public WorkingMemoryCompactionBudget withContextWindow(int window, double percent) {
        return new WorkingMemoryCompactionBudget(Math.max(1, window), percent, keepMinTokens,
                keepMinTextMessages, keepMaxTokens, summaryTargetRatio, protectFirstN, protectLastN,
                contentMaxChars, contentHeadChars, contentTailChars, summaryInputMaxChars,
                summarizerTimeoutSeconds, microKeepRecentToolResults, microToolResultMaxChars,
                maxConsecutiveFailures, temperature);
    }

    public WorkingMemoryCompactionBudget withKeepLimits(int minTokens, int minTextMessages, int maxTokens) {
        return new WorkingMemoryCompactionBudget(contextWindow, thresholdPercent,
                Math.max(0, minTokens), Math.max(0, minTextMessages), Math.max(0, maxTokens),
                summaryTargetRatio, protectFirstN, protectLastN, contentMaxChars, contentHeadChars,
                contentTailChars, summaryInputMaxChars, summarizerTimeoutSeconds,
                microKeepRecentToolResults, microToolResultMaxChars, maxConsecutiveFailures, temperature);
    }

    public WorkingMemoryCompactionBudget withProtection(int firstN, int lastN) {
        return new WorkingMemoryCompactionBudget(contextWindow, thresholdPercent, keepMinTokens,
                keepMinTextMessages, keepMaxTokens, summaryTargetRatio, Math.max(0, firstN),
                Math.max(0, lastN), contentMaxChars, contentHeadChars, contentTailChars,
                summaryInputMaxChars, summarizerTimeoutSeconds, microKeepRecentToolResults,
                microToolResultMaxChars, maxConsecutiveFailures, temperature);
    }

    public WorkingMemoryCompactionBudget withContentLimits(int maxChars, int headChars, int tailChars) {
        return new WorkingMemoryCompactionBudget(contextWindow, thresholdPercent, keepMinTokens,
                keepMinTextMessages, keepMaxTokens, summaryTargetRatio, protectFirstN, protectLastN,
                Math.max(1, maxChars), Math.max(0, headChars), Math.max(0, tailChars),
                summaryInputMaxChars, summarizerTimeoutSeconds, microKeepRecentToolResults,
                microToolResultMaxChars, maxConsecutiveFailures, temperature);
    }

    public WorkingMemoryCompactionBudget withSummaryInputLimit(int maxChars) {
        return new WorkingMemoryCompactionBudget(contextWindow, thresholdPercent, keepMinTokens,
                keepMinTextMessages, keepMaxTokens, summaryTargetRatio, protectFirstN, protectLastN,
                contentMaxChars, contentHeadChars, contentTailChars, Math.max(1, maxChars),
                summarizerTimeoutSeconds, microKeepRecentToolResults, microToolResultMaxChars,
                maxConsecutiveFailures, temperature);
    }

    public WorkingMemoryCompactionBudget withMaxConsecutiveFailures(int failures) {
        return new WorkingMemoryCompactionBudget(contextWindow, thresholdPercent, keepMinTokens,
                keepMinTextMessages, keepMaxTokens, summaryTargetRatio, protectFirstN, protectLastN,
                contentMaxChars, contentHeadChars, contentTailChars, summaryInputMaxChars,
                summarizerTimeoutSeconds, microKeepRecentToolResults, microToolResultMaxChars,
                Math.max(1, failures), temperature);
    }
}
