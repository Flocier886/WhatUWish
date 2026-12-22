package com.flocier.domain.agent.runtime.config;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ResearchDeliveryGate;
import org.springframework.util.StringUtils;

/**
 * 任务类型分层：用于在服务端唯一解析 ReAct 有效步数预算（D-026）。
 *
 * <p>只根据服务端可见的任务文本分类，不读取客户端预算字段：</p>
 * <ul>
 *   <li>{@link #RESEARCH}：正式交付/报告型任务（与 {@link ResearchDeliveryGate#hasDeliveryIntent} 同一口径），
 *       这类任务通常需要多轮检索与交付。</li>
 *   <li>{@link #STANDARD}：其余普通任务（默认桶）。</li>
 * </ul>
 */
public enum StepBudgetTier {
    STANDARD,
    RESEARCH;

    public static StepBudgetTier classify(String query) {
        if (!StringUtils.hasText(query)) {
            return STANDARD;
        }
        AgentContext probe = AgentContext.builder()
                .query(query)
                .task(query)
                .build();
        return ResearchDeliveryGate.hasDeliveryIntent(probe) ? RESEARCH : STANDARD;
    }
}
