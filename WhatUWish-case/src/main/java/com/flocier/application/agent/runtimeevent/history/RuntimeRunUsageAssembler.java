package com.flocier.application.agent.runtimeevent.history;

import com.flocier.application.agent.runtimeevent.history.dto.ContextUsageDTO;
import com.flocier.application.agent.runtimeevent.history.dto.RunTokenSummaryDTO;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;

import java.util.Comparator;
import java.util.List;
import java.util.Locale;

/**
 * 从 LLM invocation 账本重建 Run 级上下文占用与 token 汇总。
 *
 * <p>只使用已持久化的实测字段；缺少 promptTokens 时 contextUsage 返回 null，
 * 缺少 cachedPromptTokens 时 cacheStatus=NOT_SUPPORTED，绝不写 0% 命中率。</p>
 */
public final class RuntimeRunUsageAssembler {

    static final String SOURCE_MEASURED = "measured";
    static final String CACHE_REPORTED = "REPORTED";
    static final String CACHE_NOT_SUPPORTED = "NOT_SUPPORTED";
    static final String CACHE_UNKNOWN = "UNKNOWN";

    private static final Comparator<LlmInvocationLedgerEntity> ORDER =
            Comparator.comparing(LlmInvocationLedgerEntity::getStartedAt,
                            Comparator.nullsLast(Comparator.naturalOrder()))
                    .thenComparing(LlmInvocationLedgerEntity::getCreatedAt,
                            Comparator.nullsLast(Comparator.naturalOrder()))
                    .thenComparing(LlmInvocationLedgerEntity::getLlmInvocationId,
                            Comparator.nullsLast(Comparator.naturalOrder()));

    private RuntimeRunUsageAssembler() {
    }

    /**
     * 上下文占用取最后一次有实测 promptTokens 的调用：它代表当前窗口占用，
     * 不能把整个 Run 的 promptTokens 相加当成“上下文占用”。
     */
    public static ContextUsageDTO contextUsage(List<LlmInvocationLedgerEntity> invocations) {
        LlmInvocationLedgerEntity latest = (invocations == null ? List.<LlmInvocationLedgerEntity>of() : invocations)
                .stream()
                .filter(item -> item != null && item.getInputTokens() != null)
                .max(ORDER)
                .orElse(null);
        if (latest == null) {
            return null;
        }
        return new ContextUsageDTO(
                latest.getInputTokens(),
                latest.getOutputTokens(),
                latest.getMaxTokens(),
                latest.getInputTokens(),
                SOURCE_MEASURED,
                cacheStatus(latest));
    }

    public static RunTokenSummaryDTO tokenSummary(List<LlmInvocationLedgerEntity> invocations) {
        if (invocations == null || invocations.isEmpty()) {
            return null;
        }
        Integer prompt = sum(invocations, LlmInvocationLedgerEntity::getInputTokens);
        Integer completion = sum(invocations, LlmInvocationLedgerEntity::getOutputTokens);
        Integer total = sum(invocations, LlmInvocationLedgerEntity::getTotalTokens);
        Integer cached = sum(invocations, LlmInvocationLedgerEntity::getCachedPromptTokens);
        int failed = (int) invocations.stream().filter(RuntimeRunUsageAssembler::isFailed).count();
        return new RunTokenSummaryDTO(prompt, completion, total, cached, invocations.size(), failed);
    }

    private static String cacheStatus(LlmInvocationLedgerEntity invocation) {
        if (invocation.getCacheStatus() != null) {
            return invocation.getCacheStatus();
        }
        return invocation.getCachedPromptTokens() != null ? CACHE_REPORTED : CACHE_NOT_SUPPORTED;
    }

    private static boolean isFailed(LlmInvocationLedgerEntity invocation) {
        if (invocation == null || invocation.getStatus() == null) {
            return false;
        }
        String status = invocation.getStatus().trim().toUpperCase(Locale.ROOT);
        return "FAILED".equals(status) || "ERROR".equals(status) || "CANCELLED".equals(status);
    }

    private static Integer sum(List<LlmInvocationLedgerEntity> invocations,
                               java.util.function.Function<LlmInvocationLedgerEntity, Integer> extractor) {
        Integer total = null;
        for (LlmInvocationLedgerEntity invocation : invocations) {
            Integer value = extractor.apply(invocation);
            if (value != null) {
                total = total == null ? value : total + value;
            }
        }
        return total;
    }
}
