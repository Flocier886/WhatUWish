package com.flocier.domain.agent.runtime.memory.injection;

import com.flocier.domain.agent.runtime.memory.model.WorkingMemoryCompactionEvent;

import com.flocier.domain.agent.runtime.memory.working.WorkingMemoryCompactionBudget;
import com.flocier.domain.agent.runtime.memory.working.WorkingMemoryCompactionPrompt;
import com.flocier.domain.agent.runtime.memory.working.WorkingMemoryCompactor;
import com.flocier.domain.agent.runtime.memory.working.SessionWorkingMemoryRepository;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.llm.LLM;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.LlmRequest;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/** 主 ReAct 运行中压缩服务：模型决策前估算预算，压缩成功后即时替换持久化投影。 */
@Slf4j
@Service
public class SessionContextCompactionService {
    public static final String STRATEGY_MICRO_ONLY = "micro-only";
    public static final String STRATEGY_FULL_LLM = "full-llm";
    public static final String STRATEGY_LOCAL_FALLBACK = "local-fallback";
    public static final String STRATEGY_ABORT_UNCHANGED = "abort-unchanged";
    public static final String STRATEGY_DROP_OLDEST = "drop-oldest";
    public static final int STATUS_SUCCESS = 1;
    public static final int STATUS_FAILURE = 2;

    private static final int MAX_AUDIT_CHARS = 500_000;
    private static final int MAX_COMPACT_PTL_RETRIES = 3;

    private final WorkingMemoryCompactor compactor;
    private final SessionWorkingMemoryRepository repository;
    private final LLM llm;
    private final ReactorConfig config;
    private final WorkingMemoryCompactionBudget budgetOverride;
    private final ConcurrentHashMap<String, AtomicInteger> consecutiveFailures = new ConcurrentHashMap<>();

    /** 工作记忆总开关和压缩预算均由应用配置控制。 */
    @Value("${memory.working.enabled:true}") private boolean enabled = true;
    @Value("${memory.working.compaction.enabled:true}") private boolean compactionEnabled = true;
    @Value("${memory.working.context-window-tokens:100000}") private int contextWindow =
            WorkingMemoryCompactionBudget.DEFAULT_CONTEXT_WINDOW;
    @Value("${memory.working.compaction.threshold-percent:0.50}") private double thresholdPercent =
            WorkingMemoryCompactionBudget.DEFAULT_THRESHOLD_PERCENT;
    @Value("${memory.working.compaction.keep-min-tokens:10000}") private int keepMinTokens =
            WorkingMemoryCompactionBudget.DEFAULT_KEEP_MIN_TOKENS;
    @Value("${memory.working.compaction.keep-min-text-messages:5}") private int keepMinTextMessages =
            WorkingMemoryCompactionBudget.DEFAULT_KEEP_MIN_TEXT_MESSAGES;
    @Value("${memory.working.compaction.keep-max-tokens:40000}") private int keepMaxTokens =
            WorkingMemoryCompactionBudget.DEFAULT_KEEP_MAX_TOKENS;
    @Value("${memory.working.compaction.summary-target-ratio:0.20}") private double summaryTargetRatio =
            WorkingMemoryCompactionBudget.DEFAULT_SUMMARY_TARGET_RATIO;
    @Value("${memory.working.compaction.protect-first-n:3}") private int protectFirstN =
            WorkingMemoryCompactionBudget.DEFAULT_PROTECT_FIRST_N;
    @Value("${memory.working.compaction.protect-last-n:8}") private int protectLastN =
            WorkingMemoryCompactionBudget.DEFAULT_PROTECT_LAST_N;
    @Value("${memory.working.compaction.content-max-chars:6000}") private int contentMaxChars =
            WorkingMemoryCompactionBudget.DEFAULT_CONTENT_MAX_CHARS;
    @Value("${memory.working.compaction.content-head-chars:4000}") private int contentHeadChars =
            WorkingMemoryCompactionBudget.DEFAULT_CONTENT_HEAD_CHARS;
    @Value("${memory.working.compaction.content-tail-chars:1500}") private int contentTailChars =
            WorkingMemoryCompactionBudget.DEFAULT_CONTENT_TAIL_CHARS;
    @Value("${memory.working.compaction.micro-keep-recent-tool-results:5}") private int keepRecentTools =
            WorkingMemoryCompactionBudget.DEFAULT_MICRO_KEEP_RECENT_TOOL_RESULTS;
    @Value("${memory.working.compaction.micro-tool-result-max-chars:8000}") private int toolResultMaxChars =
            WorkingMemoryCompactionBudget.DEFAULT_MICRO_TOOL_RESULT_MAX_CHARS;
    @Value("${memory.working.compaction.summary-input-max-chars:160000}") private int summaryInputMaxChars =
            WorkingMemoryCompactionBudget.DEFAULT_SUMMARY_INPUT_MAX_CHARS;
    @Value("${memory.working.compaction.summarizer-timeout-seconds:120}") private int summarizerTimeoutSeconds =
            WorkingMemoryCompactionBudget.DEFAULT_SUMMARIZER_TIMEOUT_SECONDS;
    @Value("${memory.working.compaction.max-consecutive-failures:3}") private int maxConsecutiveFailures =
            WorkingMemoryCompactionBudget.DEFAULT_MAX_CONSECUTIVE_FAILURES;
    @Value("${memory.working.compaction.temperature:0.2}") private double temperature =
            WorkingMemoryCompactionBudget.DEFAULT_TEMPERATURE;

    @Autowired
    public SessionContextCompactionService(WorkingMemoryCompactor compactor,
                                           SessionWorkingMemoryRepository repository,
                                           LLM llm,
                                           ReactorConfig config) {
        this(compactor, repository, llm, config, null);
    }

    /** 测试/场景化注入预算，避免只能依赖 Spring 环境。 */
    public SessionContextCompactionService(WorkingMemoryCompactor compactor,
                                           SessionWorkingMemoryRepository repository,
                                           LLM llm,
                                           ReactorConfig config,
                                           WorkingMemoryCompactionBudget budgetOverride) {
        this.compactor = compactor;
        this.repository = repository;
        this.llm = llm;
        this.config = config;
        this.budgetOverride = budgetOverride;
    }

    /** 兼容无 Run 上下文的调用方；摘要请求不携带 runId，由账本侧辅助场景守卫跳过落账。 */
    public List<LlmMessage> applyIfNeeded(String sessionId, String requestId, String systemPrompt,
                                          String toolDescription, List<LlmMessage> messages) {
        return applyIfNeeded(sessionId, requestId, null, null, systemPrompt, toolDescription, messages);
    }

    /**
     * 先做旧工具结果微压缩；仍超阈值时生成摘要，并只在投影写入成功后返回新上下文。
     * runId/agentId 只随摘要 LLM 请求进入账本 attributes，使辅助调用附着到当前真实 Run。
     */
    public List<LlmMessage> applyIfNeeded(String sessionId, String requestId, String runId, String agentId,
                                          String systemPrompt, String toolDescription,
                                          List<LlmMessage> messages) {
        if (!enabled || !compactionEnabled || messages == null || messages.isEmpty()) return messages;
        WorkingMemoryCompactionBudget budget = budget();
        int threshold = budget.threshold();
        int before = compactor.estimateRequestTokens(systemPrompt, toolDescription, messages);

        List<LlmMessage> micro = compactor.microcompact(messages, budget.microKeepRecentToolResults(),
                budget.microToolResultMaxChars());
        int microTokens = compactor.estimateRequestTokens(systemPrompt, toolDescription, micro);
        if (microTokens < threshold) {
            if (!micro.equals(messages)) {
                return persist(sessionId, requestId, messages, micro, STRATEGY_MICRO_ONLY,
                        before, threshold, null, null, systemPrompt, toolDescription);
            }
            return messages;
        }

        WorkingMemoryCompactor.Window window = compactor.split(micro, budget);
        if (window == null) {
            if (!micro.equals(messages)) {
                return persist(sessionId, requestId, messages, micro, STRATEGY_MICRO_ONLY,
                        before, threshold, null, null, systemPrompt, toolDescription);
            }
            return messages;
        }

        String previous = window.previousSummary() != null
                ? window.previousSummary() : compactor.previousSummaryBody(micro);
        String latestUser = compactor.latestActionableUser(micro);
        String summary;
        String strategy = STRATEGY_FULL_LLM;
        String error = null;
        if (isCircuitOpen(sessionId, budget)) {
            summary = localSummary(window.middle(), previous, latestUser, budget);
            strategy = STRATEGY_LOCAL_FALLBACK;
            error = "compaction circuit open";
        } else {
            try {
                summary = summarize(window.middle(), previous, sessionId, requestId, runId, agentId, budget);
                if (summary == null || summary.isBlank()) {
                    throw new IllegalStateException("empty compaction summary");
                }
                clearFailures(sessionId);
            } catch (Exception failure) {
                error = failure.getMessage();
                if (isPermanent(failure)) {
                    record(sessionId, requestId, null, messages, messages, STRATEGY_ABORT_UNCHANGED,
                            STATUS_FAILURE, before, before, threshold, null, error);
                    return messages;
                }
                recordFailure(sessionId);
                summary = localSummary(window.middle(), previous, latestUser, budget);
                strategy = STRATEGY_LOCAL_FALLBACK;
            }
        }

        summary = WorkingMemoryCompactionPrompt.groundHistoricalTaskSnapshot(
                WorkingMemoryCompactionPrompt.formatCompactSummary(summary), latestUser);
        List<LlmMessage> compacted = compactor.buildCompacted(window, summary);
        int compactedTokens = compactor.estimateRequestTokens(systemPrompt, toolDescription, compacted);
        if (compactedTokens >= threshold) {
            int fixedTokens = compactor.estimateText(systemPrompt) + compactor.estimateText(toolDescription);
            compacted = compactor.dropOldestToFit(compacted, Math.max(1, threshold - fixedTokens));
            strategy = strategy + "+" + STRATEGY_DROP_OLDEST;
        }
        return persist(sessionId, requestId, messages, compacted, strategy, before, threshold,
                summary, error, systemPrompt, toolDescription);
    }

    private WorkingMemoryCompactionBudget budget() {
        if (budgetOverride != null) return budgetOverride;
        return new WorkingMemoryCompactionBudget(contextWindow, thresholdPercent, keepMinTokens,
                keepMinTextMessages, keepMaxTokens, summaryTargetRatio, protectFirstN, protectLastN,
                contentMaxChars, contentHeadChars, contentTailChars, summaryInputMaxChars,
                summarizerTimeoutSeconds, keepRecentTools, toolResultMaxChars,
                maxConsecutiveFailures, temperature);
    }

    /** 用现有 LLM 入口限时生成摘要；PTL 时按 tool-safe 前缀截断 middle 重试，最多 3 次。 */
    private String summarize(List<LlmMessage> middle, String previous, String sessionId,
                             String requestId, String runId, String agentId,
                             WorkingMemoryCompactionBudget budget) throws Exception {
        String model = config == null ? null : config.getSummaryModelName();
        if (model == null || model.isBlank()) model = config == null ? null : config.getReactModelName();
        boolean iterative = previous != null && !previous.isBlank();
        List<LlmMessage> current = new ArrayList<>(middle);
        Exception lastError = null;
        for (int attempt = 0; attempt <= MAX_COMPACT_PTL_RETRIES; attempt++) {
            String serialized = compactor.serializeForSummarizer(current, budget);
            String payload = iterative
                    ? WorkingMemoryCompactionPrompt.buildIterativeUserPayload(previous, serialized)
                    : serialized + "\n\nPlease provide the conversation checkpoint now.";
            Map<String, Object> attributes = new java.util.LinkedHashMap<>();
            attributes.put("scene", "working_memory_compaction");
            attributes.put("sessionId", sessionId);
            attributes.put("requestId", requestId);
            if (runId != null && !runId.isBlank()) attributes.put("runId", runId);
            if (agentId != null && !agentId.isBlank()) attributes.put("agentId", agentId);
            LlmRequest request = LlmRequest.builder().model(model).temperature(budget.temperature())
                    .messages(List.of(
                            LlmMessage.builder().role(LlmMessageRole.SYSTEM)
                                    .content(iterative
                                            ? WorkingMemoryCompactionPrompt.iterativeUpdatePrompt()
                                            : WorkingMemoryCompactionPrompt.compactPrompt()).build(),
                            LlmMessage.builder().role(LlmMessageRole.USER).content(payload).build()))
                    .attributes(attributes).build();
            CompletableFuture<String> future = CompletableFuture.supplyAsync(() -> llm.callText(request));
            try {
                String raw = future.get(Math.max(1, budget.summarizerTimeoutSeconds()), TimeUnit.SECONDS);
                String formatted = WorkingMemoryCompactionPrompt.formatCompactSummary(raw);
                if (formatted.isBlank()) throw new IllegalStateException("empty compaction summary");
                return formatted;
            } catch (Exception failure) {
                future.cancel(true);
                if (isInterrupted(failure)) Thread.currentThread().interrupt();
                lastError = failure;
                if (attempt >= MAX_COMPACT_PTL_RETRIES || !isPromptTooLong(failure)) throw failure;
                List<LlmMessage> truncated = compactor.truncateHeadForCompactRetry(current);
                if (truncated == null || truncated.size() >= current.size()) throw failure;
                current = truncated;
            }
        }
        throw lastError != null ? lastError : new IllegalStateException("compact failed without error");
    }

    /** 本地降级摘要：十段结构，并 ground 最新用户任务。 */
    private String localSummary(List<LlmMessage> middle, String previous, String latestUser,
                                WorkingMemoryCompactionBudget budget) {
        return compactor.buildStaticFallbackSummary(middle, previous, latestUser, budget);
    }

    /** 数据库替换失败时返回原消息，防止本轮后续增量与库中 READY 前缀断开。 */
    private List<LlmMessage> persist(String sessionId, String requestId, List<LlmMessage> beforeMessages,
                                     List<LlmMessage> afterMessages, String strategy, int beforeTokens,
                                     int threshold, String summary, String error, String systemPrompt,
                                     String toolDescription) {
        if (afterMessages.equals(beforeMessages)) return beforeMessages;
        String compactId = "wm-compact-" + UUID.randomUUID().toString().replace("-", "");
        try {
            if (!repository.replaceReadyProjection(sessionId, compactId, afterMessages)) compactId = null;
        } catch (Exception e) {
            log.warn("persist compacted projection failed, sessionId={}", sessionId, e);
            compactId = null;
            error = e.getMessage();
        }
        int afterTokens = compactor.estimateRequestTokens(systemPrompt, toolDescription, afterMessages);
        record(sessionId, requestId, compactId, beforeMessages, afterMessages, strategy,
                compactId == null ? STATUS_FAILURE : STATUS_SUCCESS, beforeTokens, afterTokens,
                threshold, summary, error);
        return compactId == null ? beforeMessages : afterMessages;
    }

    /** 审计记录与模型工作记忆分离；before/after 使用同一整包口径。 */
    private void record(String sessionId, String requestId, String compactId, List<LlmMessage> before,
                        List<LlmMessage> after, String strategy, int status, int beforeTokens,
                        int afterTokens, int threshold, String summary, String error) {
        WorkingMemoryCompactionEvent event = new WorkingMemoryCompactionEvent();
        event.setSessionId(sessionId);
        event.setTriggerRequestId(requestId);
        event.setCompactRequestId(compactId);
        event.setStrategy(strategy);
        event.setStatus(status);
        event.setBeforeTokens(beforeTokens);
        event.setAfterTokens(afterTokens);
        event.setBeforeMessageCount(before.size());
        event.setAfterMessageCount(after.size());
        event.setThresholdTokens(threshold);
        event.setSummaryText(summary);
        event.setBeforeMessagesJson(limit(JSON.toJSONString(before)));
        event.setAfterMessagesJson(limit(JSON.toJSONString(after)));
        event.setErrorMessage(error == null ? null : error.substring(0, Math.min(1024, error.length())));
        try {
            repository.recordCompaction(event);
        } catch (Exception e) {
            log.warn("record working memory compaction failed, sessionId={}", sessionId, e);
        }
    }

    private String limit(String text) {
        return text == null || text.length() <= MAX_AUDIT_CHARS ? text : text.substring(0, MAX_AUDIT_CHARS);
    }

    /** 认证、权限和配额错误不做本地摘要降级，保留原消息等待配置修复。 */
    private boolean isPermanent(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            String text = String.valueOf(cause.getMessage()).toLowerCase();
            if (text.contains("401") || text.contains("403") || text.contains("unauthorized")
                    || text.contains("forbidden") || text.contains("quota")
                    || text.contains("billing") || text.contains("insufficient_quota")) return true;
        }
        return false;
    }

    /** 压缩请求自身超长：截断 middle 后重试，而不是直接降级。 */
    private boolean isPromptTooLong(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            String text = cause.getMessage();
            if (text == null) continue;
            String lower = text.toLowerCase();
            if (lower.contains("prompt is too long") || lower.contains("prompt_too_long")
                    || lower.contains("context_length") || lower.contains("context length")
                    || lower.contains("maximum context") || lower.contains("max context")
                    || lower.contains("token limit") || lower.contains("too many tokens")
                    || lower.contains("413") || lower.contains("request too large")) return true;
        }
        return false;
    }

    private boolean isInterrupted(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause instanceof InterruptedException) return true;
        }
        return false;
    }

    private boolean isCircuitOpen(String sessionId, WorkingMemoryCompactionBudget budget) {
        if (sessionId == null || sessionId.isBlank()) return false;
        AtomicInteger failures = consecutiveFailures.get(sessionId);
        return failures != null && failures.get() >= Math.max(1, budget.maxConsecutiveFailures());
    }

    private void recordFailure(String sessionId) {
        if (sessionId == null || sessionId.isBlank()) return;
        consecutiveFailures.computeIfAbsent(sessionId, ignored -> new AtomicInteger(0)).incrementAndGet();
    }

    private void clearFailures(String sessionId) {
        if (sessionId == null || sessionId.isBlank()) return;
        consecutiveFailures.remove(sessionId);
    }
}
