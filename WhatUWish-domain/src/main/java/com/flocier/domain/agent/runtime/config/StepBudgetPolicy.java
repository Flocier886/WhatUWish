package com.flocier.domain.agent.runtime.config;

/**
 * D-026 步数预算分层解析（服务端唯一来源）。
 *
 * <p>配置层与默认值：</p>
 * <table border="1">
 *   <caption>Step budget layers</caption>
 *   <tr><th>层</th><th>属性</th><th>默认值</th><th>含义</th></tr>
 *   <tr><td>基础预算</td><td>{@code reactor.agent.react.max-step}</td><td>400（dev 400 / test 6 / prod 200）</td>
 *       <td>未配置分层时的既有行为</td></tr>
 *   <tr><td>标准任务</td><td>{@code reactor.agent.react.step-budget.standard}</td><td>0（继承基础预算）</td>
 *       <td>{@link StepBudgetTier#STANDARD} 覆盖值</td></tr>
 *   <tr><td>研究交付任务</td><td>{@code reactor.agent.react.step-budget.research}</td><td>0（继承基础预算）</td>
 *       <td>{@link StepBudgetTier#RESEARCH} 覆盖值</td></tr>
 *   <tr><td>硬上限</td><td>{@code reactor.agent.react.step-budget.max}</td><td>0（不额外收窄）</td>
 *       <td>对所有分层生效的上限，配置为正整数时夹取结果</td></tr>
 * </table>
 *
 * <p>解析规则：{@code effective = min(cap(if > 0), tier(if > 0) else base(if > 0) else 400)}，且不小于 1。
 * 所有分层默认继承基础预算，因此现有 dev/prod/test 与 live eval 的有效预算保持不变。</p>
 */
public record StepBudgetPolicy(int baseBudget, int standardBudget, int researchBudget, int maxCap) {

    public static final int INHERIT_BASE = 0;
    public static final int NO_CAP = 0;

    public StepBudgetPolicy {
        baseBudget = positiveOrZero(baseBudget);
        standardBudget = positiveOrZero(standardBudget);
        researchBudget = positiveOrZero(researchBudget);
        maxCap = positiveOrZero(maxCap);
    }

    public static StepBudgetPolicy of(Integer base, Integer standard, Integer research, Integer cap) {
        return new StepBudgetPolicy(
                positiveOrZero(base),
                positiveOrZero(standard),
                positiveOrZero(research),
                positiveOrZero(cap));
    }

    public int resolve(StepBudgetTier tier) {
        int base = baseBudget > 0 ? baseBudget : ReactorConfig.DEFAULT_REACT_MAX_STEPS;
        int tierBudget = switch (tier == null ? StepBudgetTier.STANDARD : tier) {
            case STANDARD -> standardBudget;
            case RESEARCH -> researchBudget;
        };
        int selected = tierBudget > 0 ? tierBudget : base;
        if (maxCap > 0) {
            selected = Math.min(selected, maxCap);
        }
        return Math.max(1, selected);
    }

    public int resolve(String query) {
        return resolve(StepBudgetTier.classify(query));
    }

    private static int positiveOrZero(int value) {
        return value > 0 ? value : 0;
    }

    private static int positiveOrZero(Integer value) {
        return value != null && value > 0 ? value : 0;
    }
}
