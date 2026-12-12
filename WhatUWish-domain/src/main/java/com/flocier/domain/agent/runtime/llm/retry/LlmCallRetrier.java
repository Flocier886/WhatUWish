package com.flocier.domain.agent.runtime.llm.retry;

import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.agent.RunCancelledException;
import com.flocier.domain.agent.runtime.llm.LlmBehaviorConfig;
import com.flocier.domain.agent.runtime.llm.LlmCallCancellation;
import com.flocier.domain.agent.runtime.llm.LlmCallException;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.LlmSettingsRegistry;
import com.flocier.domain.agent.runtime.llm.LlmTimeoutException;
import com.flocier.domain.agent.runtime.llm.LlmUserFacingError;
import org.apache.commons.lang3.StringUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.BooleanSupplier;

/**
 * LLM 调用的统一重试 / 备用模型编排。
 *
 * <p>{@code LlmExecutor}（非流式）与 {@code ToolAskExecutor}（ReAct 主路径流式）共用本类，
 * 避免两套逻辑逐渐分叉。调用方只负责：
 * <ol>
 *   <li>提供候选模型链（主模型在前，备用模型在后）</li>
 *   <li>提供单次调用（不得在单次调用内部再次进入 fallback）</li>
 *   <li>提供 {@code retryAllowed} 闸门：流式入口一旦发布过 delta 就返回 false，按失败收口，
 *       不重试、不切模型，避免重复旁白 / 重复 {@code LLM_RESPONSE} / 重复账本</li>
 * </ol>
 *
 * <p>账本写入不在这里发生，调用方必须在 {@link #execute} 成功返回后只写一次。</p>
 */
public final class LlmCallRetrier {

    private static final Logger log = LoggerFactory.getLogger(LlmCallRetrier.class);

    private LlmCallRetrier() {
    }

    /** 单次模型调用；{@code attemptNumber} 为当前模型上的 1-based 尝试序号。 */
    @FunctionalInterface
    public interface Attempt<T> {
        T call(LlmResolvedModel model, int attemptNumber);
    }

    /**
     * 重试/切换备用模型前的观测回调。实现方只做展示事件发布；
     * 回调异常由本类吞掉，不能改变重试语义。
     */
    @FunctionalInterface
    public interface RetryObserver {
        void onRetry(String label, LlmResolvedModel model, int attemptNumber, int maxAttempts,
                     long delayMs, LlmFailureClassification classification);
    }

    /** 成功结果及实际使用的模型。 */
    public record Outcome<T>(T value, LlmResolvedModel model, int attemptsOnModel) {
    }

    /**
     * 解析主模型 + 配置的备用模型链。备用别名解析失败只跳过并告警，不影响主模型。
     * 只有 {@code behavior.enableFallback=true} 时才展开备用链。
     */
    public static List<LlmResolvedModel> candidates(LlmSettingsRegistry registry,
                                                    LlmResolvedModel primary,
                                                    LlmBehaviorConfig behavior) {
        List<LlmResolvedModel> candidates = new ArrayList<>();
        candidates.add(primary);
        if (registry == null || behavior == null || !Boolean.TRUE.equals(behavior.getEnableFallback())
                || primary == null || primary.getConfig() == null
                || primary.getConfig().getFallbackModels() == null) {
            return candidates;
        }
        Set<String> seen = new LinkedHashSet<>();
        seen.add(primary.getAlias());
        for (String alias : primary.getConfig().getFallbackModels()) {
            if (StringUtils.isBlank(alias)) {
                continue;
            }
            String normalized = alias.trim();
            if (!seen.add(normalized)) {
                continue;
            }
            try {
                candidates.add(registry.resolve(normalized));
            } catch (RuntimeException resolutionFailure) {
                log.warn("llm fallback alias unavailable, alias={}, reason={}",
                        normalized, resolutionFailure.getClass().getSimpleName());
            }
        }
        return candidates;
    }

    /**
     * 有界重试 + 顺序备用模型。
     *
     * @param label        日志标签（llm / toolAsk）
     * @param candidates   主模型在前、备用模型在后
     * @param policy       重试策略
     * @param token        Run 取消信号
     * @param attempt      单次调用；抛出的 RuntimeException 由本类分类
     * @param retryAllowed 失败后是否允许继续重试/切模型；false 表示立即按失败收口
     */
    public static <T> Outcome<T> execute(String label,
                                         List<LlmResolvedModel> candidates,
                                         LlmRetryPolicy policy,
                                         RunCancellationToken token,
                                         Attempt<T> attempt,
                                         BooleanSupplier retryAllowed) {
        return execute(label, candidates, policy, token, attempt, retryAllowed, null);
    }

    /**
     * 有界重试 + 顺序备用模型，并在每次等待/切换前通知观测回调。
     *
     * @param observer 可为 null；回调失败不影响重试与最终结果
     */
    public static <T> Outcome<T> execute(String label,
                                         List<LlmResolvedModel> candidates,
                                         LlmRetryPolicy policy,
                                         RunCancellationToken token,
                                         Attempt<T> attempt,
                                         BooleanSupplier retryAllowed,
                                         RetryObserver observer) {
        if (candidates == null || candidates.isEmpty()) {
            throw new IllegalArgumentException("LLM candidates must not be empty");
        }
        LlmRetryPolicy effectivePolicy = policy == null ? LlmRetryPolicy.defaults() : policy;
        BooleanSupplier gate = retryAllowed == null ? () -> true : retryAllowed;

        RuntimeException lastFailure = null;
        LlmFailureClassification lastClassification = null;
        for (int index = 0; index < candidates.size(); index++) {
            LlmResolvedModel candidate = candidates.get(index);
            for (int attemptNumber = 1; attemptNumber <= effectivePolicy.maxAttempts(); attemptNumber++) {
                if (isCancelled(token)) {
                    throw new RunCancelledException();
                }
                try {
                    T value = attempt.call(candidate, attemptNumber);
                    return new Outcome<>(value, candidate, attemptNumber);
                } catch (RunCancelledException cancelled) {
                    throw cancelled;
                } catch (RuntimeException failure) {
                    if (isCancelled(token)) {
                        throw new RunCancelledException();
                    }
                    LlmFailureClassification classification = LlmFailureClassifier.classify(failure, false);
                    if (classification.isCancelled()) {
                        throw new RunCancelledException();
                    }
                    lastFailure = failure;
                    lastClassification = classification;

                    // 流式入口已发布 delta 时不得重试/切模型：按失败收口，避免重复输出。
                    if (!gate.getAsBoolean()) {
                        throw toStableFailure(classification, failure);
                    }
                    if (!classification.isRetryable() || attemptNumber >= effectivePolicy.maxAttempts()) {
                        break;
                    }
                    long delayMs = LlmRetryDelay.calculate(effectivePolicy, attemptNumber, classification.retryAfterMs());
                    log.warn("{} transient failure, alias={}, attempt={}/{}, reason={}, code={}, status={}, retryInMs={}",
                            label,
                            candidate.getAlias(),
                            attemptNumber,
                            effectivePolicy.maxAttempts(),
                            classification.reason(),
                            classification.code(),
                            classification.statusCode(),
                            delayMs);
                    // attempt 与 master 同口径：即将进行的 1-based 尝试序号。
                    notifyRetry(observer, label, candidate, attemptNumber + 1, effectivePolicy.maxAttempts(),
                            delayMs, classification);
                    sleepBeforeRetry(token, delayMs);
                }
            }

            boolean hasNextCandidate = index < candidates.size() - 1;
            if (!hasNextCandidate || lastClassification == null || !lastClassification.isFallbackEligible()) {
                throw toStableFailure(lastClassification, lastFailure);
            }
            LlmResolvedModel next = candidates.get(index + 1);
            log.warn("{} fallback start, fromAlias={}, toAlias={}, reason={}, code={}, status={}, candidate={}/{}",
                    label,
                    candidate.getAlias(),
                    next.getAlias(),
                    lastClassification.reason(),
                    lastClassification.code(),
                    lastClassification.statusCode(),
                    index + 1,
                    candidates.size());
            notifyRetry(observer, label, next, 1, effectivePolicy.maxAttempts(), 0L, lastClassification);
        }
        throw toStableFailure(lastClassification, lastFailure);
    }

    private static void notifyRetry(RetryObserver observer, String label, LlmResolvedModel model,
                                    int attemptNumber, int maxAttempts, long delayMs,
                                    LlmFailureClassification classification) {
        if (observer == null) {
            return;
        }
        try {
            observer.onRetry(label, model, attemptNumber, maxAttempts, delayMs, classification);
        } catch (RuntimeException observerFailure) {
            log.warn("{} retry observer failed, alias={}, attempt={}/{}, errorType={}",
                    label,
                    model == null ? null : model.getAlias(),
                    attemptNumber,
                    maxAttempts,
                    observerFailure.getClass().getSimpleName());
        }
    }

    private static RuntimeException toStableFailure(LlmFailureClassification classification,
                                                    RuntimeException lastFailure) {
        LlmFailureClassification effective = classification == null
                ? LlmFailureClassification.of(LlmErrorCode.LLM_REQUEST_FAILED,
                "Model request failed.", LlmFailureReason.UNKNOWN, false)
                : classification;
        String userMessage = LlmUserFacingError.messageFor(effective);
        if (effective.reason() == LlmFailureReason.CANCELLED) {
            return new RunCancelledException();
        }
        if (effective.code() == LlmErrorCode.LLM_TIMEOUT) {
            return new LlmTimeoutException(userMessage, lastFailure);
        }
        return new LlmCallException(effective, userMessage, lastFailure);
    }

    /** 退避等待也响应 Run 取消：取消时立即中止，不把中断泄漏到后续逻辑。 */
    private static void sleepBeforeRetry(RunCancellationToken token, long delayMs) {
        if (delayMs <= 0) {
            if (isCancelled(token)) {
                throw new RunCancelledException();
            }
            return;
        }
        LlmCallCancellation.call(token, () -> {
            try {
                Thread.sleep(delayMs);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new RunCancelledException();
            }
            return null;
        });
    }

    private static boolean isCancelled(RunCancellationToken token) {
        return token != null && token.isCancelled();
    }
}
