package com.flocier.domain.agent.runtime.memory;

import com.flocier.domain.agent.runtime.memory.injection.MemoryInjectionBudgetPolicy;

import com.flocier.domain.agent.runtime.memory.model.LedgerMemoryBuildCommandEntity;
import com.flocier.domain.agent.runtime.memory.model.SessionMemoryView;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;


/**
 * 记忆门面。
 * memoryPrompt 只来自 Ledger 连续历史。
 */
@Slf4j
@Component
public class MemoryFacade {

    private final LedgerMemoryExtractor ledgerMemoryExtractor;
    private final MemoryInjectionBudgetPolicy memoryInjectionBudgetPolicy;

    @Autowired
    public MemoryFacade(LedgerMemoryExtractor ledgerMemoryExtractor,
                        MemoryInjectionBudgetPolicy memoryInjectionBudgetPolicy) {
        this.ledgerMemoryExtractor = ledgerMemoryExtractor;
        this.memoryInjectionBudgetPolicy = memoryInjectionBudgetPolicy;
    }

    /**
     * 仅构建记忆注入文本，不拼接原始任务。
     * 用于主链路中将 task 与 memoryPrompt 分离，避免后续节点误把记忆当成用户原始输入反复传播。
     */
    public String buildMemoryPrompt(String sessionId,
                                    String currentRunId,
                                    String currentRequestId) {
        if (!StringUtils.hasText(sessionId)) {
            return "";
        }
        return loadLedgerPrompt(sessionId, currentRunId, currentRequestId);
    }

    private String loadLedgerPrompt(String sessionId, String currentRunId, String currentRequestId) {
        if (ledgerMemoryExtractor == null || memoryInjectionBudgetPolicy == null) {
            return "";
        }
        try {
            SessionMemoryView rawView = ledgerMemoryExtractor.extract(LedgerMemoryBuildCommandEntity.builder()
                    .sessionId(sessionId)
                    .currentRunId(currentRunId)
                    .currentRequestId(currentRequestId)
                    .build());
            SessionMemoryView budgetedView = memoryInjectionBudgetPolicy.apply(rawView);
            return budgetedView == null ? "" : budgetedView.getInjectionText();
        } catch (Exception e) {
            log.warn("load ledger memory failed, continue without it. sessionId:{} err:{}", sessionId, e.getMessage());
            return "";
        }
    }

}
