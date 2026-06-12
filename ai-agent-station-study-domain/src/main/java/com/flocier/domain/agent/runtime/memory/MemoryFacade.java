package com.flocier.domain.agent.runtime.memory;

import com.flocier.domain.agent.model.entity.LedgerMemoryBuildCommandEntity;
import com.flocier.domain.agent.model.entity.SessionMemoryView;
import com.flocier.domain.agent.model.entity.ShortTermMemoryAppendCommandEntity;
import com.flocier.domain.agent.model.entity.ShortTermMemoryQueryCommandEntity;
import com.flocier.domain.agent.model.entity.ShortTermMemoryQueryResultEntity;
import com.flocier.domain.agent.model.entity.ShortTermMemoryRecordEntity;
import com.flocier.domain.agent.service.IMemoryService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.List;

/**
 * 记忆门面。
 * 统一组合旧的短期会话记忆与新的基于 Ledger 的结构化记忆。
 */
@Slf4j
@Component
public class MemoryFacade {

    private final IMemoryService memoryService;
    private final LedgerMemoryExtractor ledgerMemoryExtractor;
    private final MemoryInjectionBudgetPolicy memoryInjectionBudgetPolicy;

    @Autowired
    public MemoryFacade(IMemoryService memoryService,
                        LedgerMemoryExtractor ledgerMemoryExtractor,
                        MemoryInjectionBudgetPolicy memoryInjectionBudgetPolicy) {
        this.memoryService = memoryService;
        this.ledgerMemoryExtractor = ledgerMemoryExtractor;
        this.memoryInjectionBudgetPolicy = memoryInjectionBudgetPolicy;
    }

    /**
     * 兼容旧测试和手动构造场景。
     * 当未提供 Ledger Memory 依赖时，只启用短期记忆逻辑。
     */
    public MemoryFacade(IMemoryService memoryService) {
        this(memoryService, null, null);
    }

    public String buildPromptWithMemory(String originalTask, String sessionId, int recentRounds) {
        return buildPromptWithMemory(originalTask, sessionId, null, null, recentRounds);
    }

    /**
     * 构建最终要注入模型的记忆提示。
     * 这里会同时组合短期摘要记忆与 Ledger 结构化记忆。
     */
    public String buildPromptWithMemory(String originalTask,
                                        String sessionId,
                                        String currentRunId,
                                        String currentRequestId,
                                        int recentRounds) {
        String mergedPrompt = buildMemoryPrompt(sessionId, currentRunId, currentRequestId, recentRounds);
        if (!StringUtils.hasText(mergedPrompt)) {
            return originalTask;
        }
        return originalTask + "\n\n" + mergedPrompt;
    }

    /**
     * 仅构建记忆注入文本，不拼接原始任务。
     * 用于主链路中将 task 与 memoryPrompt 分离，避免后续节点误把记忆当成用户原始输入反复传播。
     */
    public String buildMemoryPrompt(String sessionId,
                                    String currentRunId,
                                    String currentRequestId,
                                    int recentRounds) {
        if (!StringUtils.hasText(sessionId)) {
            return "";
        }
        String shortTermPrompt = loadShortTermPrompt(sessionId, recentRounds);
        String ledgerPrompt = loadLedgerPrompt(sessionId, currentRunId, currentRequestId);
        return mergeMemoryPrompts(shortTermPrompt, ledgerPrompt);
    }

    public void appendMemory(String sessionId, String userQuestion, String finalAnswer, int windowSize) {
        if (!StringUtils.hasText(sessionId) || !StringUtils.hasText(userQuestion) || !StringUtils.hasText(finalAnswer)) {
            return;
        }
        try {
            memoryService.appendShortTermMemory(ShortTermMemoryAppendCommandEntity.builder()
                    .sessionId(sessionId)
                    .userQuestion(userQuestion)
                    .finalAnswer(finalAnswer)
                    .windowSize(windowSize)
                    .build());
        } catch (Exception e) {
            log.warn("append memory failed. sessionId:{} err:{}", sessionId, e.getMessage());
        }
    }

    private String loadShortTermPrompt(String sessionId, int recentRounds) {
        try {
            ShortTermMemoryQueryResultEntity memoryContext = memoryService.queryShortTermMemory(
                    ShortTermMemoryQueryCommandEntity.builder()
                            .sessionId(sessionId)
                            .recentRounds(recentRounds)
                            .build()
            );
            if (memoryContext == null) {
                return "";
            }
            return buildShortTermMemoryPrompt(memoryContext);
        } catch (Exception e) {
            log.warn("load short-term memory failed, continue without it. sessionId:{} err:{}", sessionId, e.getMessage());
            return "";
        }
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

    /**
     * 构建短期会话记忆提示，保留现有 Redis/摘要记忆能力。
     */
    private String buildShortTermMemoryPrompt(ShortTermMemoryQueryResultEntity memoryContext) {
        StringBuilder prompt = new StringBuilder();
        if (StringUtils.hasText(memoryContext.getSummary())) {
            prompt.append("【短期会话摘要】\n")
                    .append(memoryContext.getSummary().trim())
                    .append("\n");
        }
        List<ShortTermMemoryRecordEntity> recentRecords = memoryContext.getRecentRecords();
        if (recentRecords != null && !recentRecords.isEmpty()) {
            prompt.append("【最近对话记录】\n");
            for (ShortTermMemoryRecordEntity record : recentRecords) {
                prompt.append("- Q: ").append(record.getUserQuestion()).append("\n")
                        .append("  A: ").append(record.getFinalAnswer()).append("\n");
            }
        }
        if (prompt.isEmpty()) {
            return "";
        }
        return "以下内容为短期会话记忆，请按需参考：\n" + prompt;
    }

    private String mergeMemoryPrompts(String shortTermPrompt, String ledgerPrompt) {
        if (!StringUtils.hasText(shortTermPrompt)) {
            return ledgerPrompt;
        }
        if (!StringUtils.hasText(ledgerPrompt)) {
            return shortTermPrompt;
        }
        return shortTermPrompt + "\n\n" + ledgerPrompt;
    }
}
