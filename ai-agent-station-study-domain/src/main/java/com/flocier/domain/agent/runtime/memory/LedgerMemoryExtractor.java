package com.flocier.domain.agent.runtime.memory;

import com.flocier.domain.agent.model.entity.ArtifactMemoryItem;
import com.flocier.domain.agent.model.entity.FactMemoryItem;
import com.flocier.domain.agent.model.entity.LedgerMemoryBuildCommandEntity;
import com.flocier.domain.agent.model.entity.SessionMemoryView;
import com.flocier.domain.agent.model.entity.TaskMemoryItem;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.ledger.model.entity.LedgerRunQueryEntity;
import com.flocier.domain.ledger.model.entity.LedgerRunView;
import com.flocier.domain.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.ledger.model.entity.SessionLedgerEntity;
import com.flocier.domain.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.ledger.service.LedgerQueryService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;

/**
 * 从 Ledger 中提取 Memory V1 候选信息。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class LedgerMemoryExtractor {

    private final LedgerQueryService ledgerQueryService;

    /**
     * 构建未裁剪的 Session 记忆视图。
     */
    public SessionMemoryView extract(LedgerMemoryBuildCommandEntity command) {
        if (command == null || !StringUtils.hasText(command.getSessionId())) {
            return SessionMemoryView.builder().build();
        }
        Optional<SessionLedgerEntity> sessionOptional = ledgerQueryService.querySession(command.getSessionId());
        List<RunLedgerEntity> runs = ledgerQueryService.queryRuns(LedgerRunQueryEntity.builder()
                .sessionId(command.getSessionId())
                .limit(10)
                .build()).stream()
                .filter(item -> item != null)
                .filter(item -> !StringUtils.hasText(command.getCurrentRunId()) || !command.getCurrentRunId().equals(item.getRunId()))
                .sorted(Comparator.comparing(RunLedgerEntity::getStartedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .toList();

        List<String> runSummaries = new ArrayList<>();
        List<FactMemoryItem> factMemories = new ArrayList<>();
        List<TaskMemoryItem> taskMemories = new ArrayList<>();
        List<ArtifactMemoryItem> artifactMemories = new ArrayList<>();

        for (RunLedgerEntity run : runs) {
            String summary = summarizeRun(run);
            if (StringUtils.hasText(summary)) {
                runSummaries.add(summary);
            }
            Optional<LedgerRunView> runViewOptional = ledgerQueryService.queryRunView(run.getRunId());
            if (runViewOptional.isEmpty()) {
                continue;
            }
            LedgerRunView runView = runViewOptional.get();
            collectLlmFacts(run, runView.getLlmInvocations(), factMemories);
            collectToolFacts(run, runView.getToolInvocations(), factMemories);
            collectTaskMemories(run, taskMemories);
            collectArtifacts(run, runView.getArtifacts(), artifactMemories);
        }

        return SessionMemoryView.builder()
                .sessionId(command.getSessionId())
                .currentRunId(command.getCurrentRunId())
                .sessionSummary(buildSessionSummary(sessionOptional.orElse(null)))
                .recentRunSummaries(runSummaries)
                .factMemories(deduplicateFacts(factMemories))
                .taskMemories(taskMemories)
                .artifactMemories(deduplicateArtifacts(artifactMemories))
                .build();
    }

    private String buildSessionSummary(SessionLedgerEntity session) {
        if (session == null) {
            return "";
        }
        List<String> parts = new ArrayList<>();
        if (StringUtils.hasText(session.getTitle())) {
            parts.add("会话主题：" + session.getTitle().trim());
        }
        if (StringUtils.hasText(session.getLatestQueryText())) {
            parts.add("最近问题：" + shorten(session.getLatestQueryText(), 120));
        }
        if (StringUtils.hasText(session.getLatestSummaryText())) {
            parts.add("最近结论：" + shorten(session.getLatestSummaryText(), 160));
        }
        return String.join("；", parts);
    }

    private String summarizeRun(RunLedgerEntity run) {
        if (run == null) {
            return "";
        }
        StringBuilder builder = new StringBuilder();
        builder.append("run=").append(defaultText(run.getRunId()));
        if (StringUtils.hasText(run.getStatus())) {
            builder.append("，状态=").append(run.getStatus());
        }
        if (StringUtils.hasText(run.getSummary())) {
            builder.append("，摘要=").append(shorten(run.getSummary(), 120));
        } else if (StringUtils.hasText(run.getErrorMessage())) {
            builder.append("，错误=").append(shorten(run.getErrorMessage(), 120));
        }
        return builder.toString();
    }

    private void collectLlmFacts(RunLedgerEntity run,
                                 List<LlmInvocationLedgerEntity> invocations,
                                 List<FactMemoryItem> factMemories) {
        if (invocations == null) {
            return;
        }
        for (LlmInvocationLedgerEntity item : invocations) {
            if (!StringUtils.hasText(item.getResponseSummary())) {
                continue;
            }
            factMemories.add(FactMemoryItem.builder()
                    .memoryId("fact-llm-" + item.getLlmInvocationId())
                    .sessionId(item.getSessionId())
                    .sourceType("llm")
                    .sourceId(item.getLlmInvocationId())
                    .factType("llm_summary")
                    .factSummary(shorten(item.getResponseSummary(), 180))
                    .evidenceSummary(shorten(item.getRequestSummary(), 120))
                    .confidence("summary".equalsIgnoreCase(item.getScene()) ? 85 : 70)
                    .confirmedByUser(false)
                    .createdAt(item.getFinishedAt() != null ? item.getFinishedAt() : item.getCreatedAt())
                    .build());
        }
        if (run != null && StringUtils.hasText(run.getSummary())) {
            factMemories.add(FactMemoryItem.builder()
                    .memoryId("fact-run-" + run.getRunId())
                    .sessionId(run.getSessionId())
                    .sourceType("run")
                    .sourceId(run.getRunId())
                    .factType("run_summary")
                    .factSummary(shorten(run.getSummary(), 180))
                    .evidenceSummary(run.getTriggerSource())
                    .confidence(90)
                    .confirmedByUser(false)
                    .createdAt(run.getFinishedAt() != null ? run.getFinishedAt() : run.getCreatedAt())
                    .build());
        }
    }

    private void collectToolFacts(RunLedgerEntity run,
                                  List<ToolInvocationLedgerEntity> invocations,
                                  List<FactMemoryItem> factMemories) {
        if (invocations == null) {
            return;
        }
        for (ToolInvocationLedgerEntity item : invocations) {
            if (!StringUtils.hasText(item.getResponseSummary())) {
                continue;
            }
            factMemories.add(FactMemoryItem.builder()
                    .memoryId("fact-tool-" + item.getToolInvocationId())
                    .sessionId(item.getSessionId())
                    .sourceType("tool")
                    .sourceId(item.getToolInvocationId())
                    .factType("tool_observation")
                    .factSummary(item.getToolName() + "：" + shorten(item.getResponseSummary(), 160))
                    .evidenceSummary(shorten(item.getRequestSummary(), 100))
                    .confidence("SUCCESS".equalsIgnoreCase(item.getStatus()) ? 85 : 60)
                    .confirmedByUser(false)
                    .createdAt(item.getFinishedAt() != null ? item.getFinishedAt() : item.getCreatedAt())
                    .build());
            if ("FAILED".equalsIgnoreCase(item.getStatus()) && StringUtils.hasText(item.getErrorMessage())) {
                factMemories.add(FactMemoryItem.builder()
                        .memoryId("fact-tool-failed-" + item.getToolInvocationId())
                        .sessionId(item.getSessionId())
                        .sourceType("tool")
                        .sourceId(item.getToolInvocationId())
                        .factType("tool_failure")
                        .factSummary(item.getToolName() + " 失败：" + shorten(item.getErrorMessage(), 120))
                        .evidenceSummary(shorten(item.getRequestSummary(), 100))
                        .confidence(75)
                        .confirmedByUser(false)
                        .createdAt(item.getFinishedAt() != null ? item.getFinishedAt() : item.getCreatedAt())
                        .build());
            }
        }
        if (run != null && "FAILED".equalsIgnoreCase(run.getStatus()) && StringUtils.hasText(run.getErrorMessage())) {
            factMemories.add(FactMemoryItem.builder()
                    .memoryId("fact-run-failed-" + run.getRunId())
                    .sessionId(run.getSessionId())
                    .sourceType("run")
                    .sourceId(run.getRunId())
                    .factType("run_failure")
                    .factSummary("本次执行失败：" + shorten(run.getErrorMessage(), 120))
                    .evidenceSummary(run.getErrorCode())
                    .confidence(85)
                    .confirmedByUser(false)
                    .createdAt(run.getFinishedAt() != null ? run.getFinishedAt() : run.getCreatedAt())
                    .build());
        }
    }

    private void collectTaskMemories(RunLedgerEntity run, List<TaskMemoryItem> taskMemories) {
        if (run == null) {
            return;
        }
        String nextAction = "FAILED".equalsIgnoreCase(run.getStatus())
                ? "排查失败原因并补充修复"
                : "基于当前结论继续推进下一步实现";
        String blockingIssue = "FAILED".equalsIgnoreCase(run.getStatus()) ? shorten(run.getErrorMessage(), 120) : "";
        taskMemories.add(TaskMemoryItem.builder()
                .memoryId("task-" + run.getRunId())
                .sessionId(run.getSessionId())
                .runId(run.getRunId())
                .taskType("run_progress")
                .taskSummary(summarizeRun(run))
                .progressStatus(defaultText(run.getStatus()))
                .nextAction(nextAction)
                .blockingIssue(blockingIssue)
                .createdAt(run.getFinishedAt() != null ? run.getFinishedAt() : run.getCreatedAt())
                .build());
    }

    private void collectArtifacts(RunLedgerEntity run,
                                  List<ArtifactLedgerEntity> artifacts,
                                  List<ArtifactMemoryItem> artifactMemories) {
        if (artifacts == null) {
            return;
        }
        for (ArtifactLedgerEntity artifact : artifacts) {
            if (!isImportantArtifact(artifact)) {
                continue;
            }
            artifactMemories.add(ArtifactMemoryItem.builder()
                    .memoryId("artifact-" + artifact.getArtifactId())
                    .sessionId(artifact.getSessionId())
                    .runId(run == null ? artifact.getRunId() : run.getRunId())
                    .artifactId(artifact.getArtifactId())
                    .artifactType(artifact.getArtifactType())
                    .artifactName(artifact.getArtifactName())
                    .storageRef(artifact.getStorageRef())
                    .usageSummary(shorten(artifact.getContentSummary(), 140))
                    .sourceName(StringUtils.hasText(artifact.getSourceType()) ? artifact.getSourceType() : "artifact")
                    .createdAt(artifact.getCreatedAt())
                    .build());
        }
    }

    private boolean isImportantArtifact(ArtifactLedgerEntity artifact) {
        if (artifact == null) {
            return false;
        }
        if ("tool_result".equalsIgnoreCase(artifact.getArtifactType())) {
            return true;
        }
        return StringUtils.hasText(artifact.getStorageRef()) || StringUtils.hasText(artifact.getContentSummary());
    }

    private List<FactMemoryItem> deduplicateFacts(List<FactMemoryItem> items) {
        List<FactMemoryItem> result = new ArrayList<>();
        List<String> existed = new ArrayList<>();
        for (FactMemoryItem item : items) {
            String key = item.getFactType() + "|" + item.getFactSummary();
            if (existed.contains(key)) {
                continue;
            }
            existed.add(key);
            result.add(item);
        }
        return result;
    }

    private List<ArtifactMemoryItem> deduplicateArtifacts(List<ArtifactMemoryItem> items) {
        List<ArtifactMemoryItem> result = new ArrayList<>();
        List<String> existed = new ArrayList<>();
        for (ArtifactMemoryItem item : items) {
            String key = item.getArtifactType() + "|" + item.getArtifactName() + "|" + item.getStorageRef();
            if (existed.contains(key)) {
                continue;
            }
            existed.add(key);
            result.add(item);
        }
        return result;
    }

    private String defaultText(String text) {
        return text == null ? "" : text;
    }

    private String shorten(String text, int maxLength) {
        if (!StringUtils.hasText(text)) {
            return "";
        }
        String normalized = text.replace('\n', ' ').replace('\r', ' ').trim();
        if (normalized.length() <= maxLength) {
            return normalized;
        }
        return normalized.substring(0, maxLength) + "...";
    }
}
