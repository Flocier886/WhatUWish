package com.flocier.domain.agent.runtime.memory;

import com.flocier.domain.agent.model.entity.ShortTermMemoryAppendCommandEntity;
import com.flocier.domain.agent.model.entity.ShortTermMemoryQueryCommandEntity;
import com.flocier.domain.agent.model.entity.ShortTermMemoryQueryResultEntity;
import com.flocier.domain.agent.model.entity.ShortTermMemoryRecordEntity;
import com.flocier.domain.agent.service.IMemoryService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.List;

@Slf4j
@Component
@RequiredArgsConstructor
public class MemoryFacade {

    private final IMemoryService memoryService;

    public String buildPromptWithMemory(String originalTask, String sessionId, int recentRounds) {
        if (!StringUtils.hasText(sessionId)) {
            return originalTask;
        }
        try {
            ShortTermMemoryQueryResultEntity memoryContext = memoryService.queryShortTermMemory(
                    ShortTermMemoryQueryCommandEntity.builder()
                            .sessionId(sessionId)
                            .recentRounds(recentRounds)
                            .build()
            );
            if (memoryContext == null) {
                return originalTask;
            }
            String memoryPrompt = buildMemoryPrompt(memoryContext);
            if (!StringUtils.hasText(memoryPrompt)) {
                return originalTask;
            }
            return originalTask + "\n\n" + memoryPrompt;
        } catch (Exception e) {
            log.warn("load memory failed, continue without memory. sessionId:{} err:{}", sessionId, e.getMessage());
            return originalTask;
        }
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

    private String buildMemoryPrompt(ShortTermMemoryQueryResultEntity memoryContext) {
        StringBuilder prompt = new StringBuilder();
        if (StringUtils.hasText(memoryContext.getSummary())) {
            prompt.append("【历史记忆摘要】\n")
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
        return "以下内容为会话记忆，请在回答时按需参考：\n" + prompt;
    }
}
