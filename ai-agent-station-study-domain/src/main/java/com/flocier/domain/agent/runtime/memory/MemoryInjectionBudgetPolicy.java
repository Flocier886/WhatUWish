package com.flocier.domain.agent.runtime.memory;

import com.flocier.domain.agent.model.entity.ArtifactMemoryItem;
import com.flocier.domain.agent.model.entity.FactMemoryItem;
import com.flocier.domain.agent.model.entity.SessionMemoryView;
import com.flocier.domain.agent.model.entity.TaskMemoryItem;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.util.CollectionUtils;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.List;

/**
 * Ledger Memory 注入预算策略。
 * 负责限制注入主链路的记忆条目数与最终文本长度，避免历史无限膨胀。
 */
@Slf4j
@Component
public class MemoryInjectionBudgetPolicy {

    private final int maxRecentRunSummaries;
    private final int maxFactMemories;
    private final int maxTaskMemories;
    private final int maxArtifactMemories;
    private final int maxPromptChars;

    public MemoryInjectionBudgetPolicy(
            @Value("${memory.ledger.max-recent-run-summaries:4}") int maxRecentRunSummaries,
            @Value("${memory.ledger.max-fact-memories:6}") int maxFactMemories,
            @Value("${memory.ledger.max-task-memories:4}") int maxTaskMemories,
            @Value("${memory.ledger.max-artifact-memories:4}") int maxArtifactMemories,
            @Value("${memory.ledger.max-prompt-chars:2200}") int maxPromptChars) {
        this.maxRecentRunSummaries = Math.max(1, maxRecentRunSummaries);
        this.maxFactMemories = Math.max(1, maxFactMemories);
        this.maxTaskMemories = Math.max(1, maxTaskMemories);
        this.maxArtifactMemories = Math.max(1, maxArtifactMemories);
        this.maxPromptChars = Math.max(200, maxPromptChars);
    }

    /**
     * 根据预算裁剪并生成最终注入文本。
     */
    public SessionMemoryView apply(SessionMemoryView rawView) {
        if (rawView == null) {
            return SessionMemoryView.builder().build();
        }
        SessionMemoryView.SessionMemoryViewBuilder builder = SessionMemoryView.builder()
                .sessionId(rawView.getSessionId())
                .currentRunId(rawView.getCurrentRunId())
                .sessionSummary(rawView.getSessionSummary());

        List<String> runSummaries = limitList(rawView.getRecentRunSummaries(), maxRecentRunSummaries);
        List<FactMemoryItem> factMemories = limitList(rawView.getFactMemories(), maxFactMemories);
        List<TaskMemoryItem> taskMemories = limitList(rawView.getTaskMemories(), maxTaskMemories);
        List<ArtifactMemoryItem> artifactMemories = limitList(rawView.getArtifactMemories(), maxArtifactMemories);

        String injectionText = buildPrompt(rawView.getSessionSummary(), runSummaries, factMemories, taskMemories, artifactMemories);

        while (injectionText.length() > maxPromptChars) {
            if (!runSummaries.isEmpty()) {
                runSummaries.remove(0);
            } else if (!artifactMemories.isEmpty()) {
                artifactMemories.remove(artifactMemories.size() - 1);
            } else if (factMemories.size() > 1) {
                factMemories.remove(factMemories.size() - 1);
            } else if (taskMemories.size() > 1) {
                taskMemories.remove(taskMemories.size() - 1);
            } else {
                injectionText = injectionText.substring(0, maxPromptChars).trim();
                break;
            }
            injectionText = buildPrompt(rawView.getSessionSummary(), runSummaries, factMemories, taskMemories, artifactMemories);
        }

        builder.recentRunSummaries(runSummaries)
                .factMemories(factMemories)
                .taskMemories(taskMemories)
                .artifactMemories(artifactMemories)
                .injectionText(injectionText)
                .estimatedTokens(injectionText.length());

        log.info("ledger memory budget applied, sessionId={}, runCount={}, factCount={}, taskCount={}, artifactCount={}, promptChars={}",
                rawView.getSessionId(),
                runSummaries.size(),
                factMemories.size(),
                taskMemories.size(),
                artifactMemories.size(),
                injectionText.length());
        return builder.build();
    }

    private String buildPrompt(String sessionSummary,
                               List<String> runSummaries,
                               List<FactMemoryItem> factMemories,
                               List<TaskMemoryItem> taskMemories,
                               List<ArtifactMemoryItem> artifactMemories) {
        StringBuilder prompt = new StringBuilder();
        if (StringUtils.hasText(sessionSummary)) {
            prompt.append("【会话历史摘要】\n")
                    .append(sessionSummary.trim())
                    .append("\n\n");
        }
        if (!CollectionUtils.isEmpty(runSummaries)) {
            prompt.append("【最近执行摘要】\n");
            for (String item : runSummaries) {
                prompt.append("- ").append(item).append("\n");
            }
            prompt.append("\n");
        }
        if (!CollectionUtils.isEmpty(factMemories)) {
            prompt.append("【已确认的重要事实】\n");
            for (FactMemoryItem item : factMemories) {
                prompt.append("- ").append(defaultText(item.getFactSummary())).append("\n");
            }
            prompt.append("\n");
        }
        if (!CollectionUtils.isEmpty(taskMemories)) {
            prompt.append("【当前任务推进】\n");
            for (TaskMemoryItem item : taskMemories) {
                prompt.append("- ").append(defaultText(item.getTaskSummary()));
                if (StringUtils.hasText(item.getNextAction())) {
                    prompt.append("；下一步：").append(item.getNextAction().trim());
                }
                if (StringUtils.hasText(item.getBlockingIssue())) {
                    prompt.append("；阻塞：").append(item.getBlockingIssue().trim());
                }
                prompt.append("\n");
            }
            prompt.append("\n");
        }
        if (!CollectionUtils.isEmpty(artifactMemories)) {
            prompt.append("【可复用的重要产物】\n");
            for (ArtifactMemoryItem item : artifactMemories) {
                prompt.append("- ").append(defaultText(item.getArtifactName()));
                if (StringUtils.hasText(item.getUsageSummary())) {
                    prompt.append("：").append(item.getUsageSummary().trim());
                }
                prompt.append("\n");
            }
            prompt.append("\n");
        }
        if (prompt.isEmpty()) {
            return "";
        }
        return "以下内容为基于账本提炼出的结构化记忆，请按需参考：\n" + prompt.toString().trim();
    }

    private <T> List<T> limitList(List<T> source, int limit) {
        if (CollectionUtils.isEmpty(source)) {
            return new ArrayList<>();
        }
        List<T> result = new ArrayList<>();
        int start = Math.max(0, source.size() - limit);
        for (int i = start; i < source.size(); i++) {
            result.add(source.get(i));
        }
        return result;
    }

    private String defaultText(String value) {
        return StringUtils.hasText(value) ? value.trim() : "";
    }
}
