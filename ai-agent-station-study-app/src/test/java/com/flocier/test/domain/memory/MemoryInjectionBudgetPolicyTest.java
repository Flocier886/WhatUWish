package com.flocier.test.domain.memory;

import com.flocier.domain.agent.model.entity.ArtifactMemoryItem;
import com.flocier.domain.agent.model.entity.FactMemoryItem;
import com.flocier.domain.agent.model.entity.SessionMemoryView;
import com.flocier.domain.agent.model.entity.TaskMemoryItem;
import com.flocier.domain.agent.runtime.memory.MemoryInjectionBudgetPolicy;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;
import java.util.List;

public class MemoryInjectionBudgetPolicyTest {

    @Test
    public void shouldTrimMemoryItemsWithinBudgetAndKeepTaskPriority() {
        MemoryInjectionBudgetPolicy policy = new MemoryInjectionBudgetPolicy(2, 2, 2, 2, 180);

        SessionMemoryView rawView = SessionMemoryView.builder()
                .sessionId("session-budget")
                .sessionSummary("这是一个很长的会话摘要，用来验证预算裁剪逻辑是否会在超长场景下优先保留任务推进和关键事实。")
                .recentRunSummaries(List.of(
                        "run-1：很旧的历史记录",
                        "run-2：中间历史记录",
                        "run-3：最新的历史记录"))
                .factMemories(List.of(
                        fact("f1", "关键事实一"),
                        fact("f2", "关键事实二"),
                        fact("f3", "低优先级事实三")))
                .taskMemories(List.of(
                        task("t1", "当前正在推进 memory 模块", "继续补齐主链路"),
                        task("t2", "下一步需要做预算控制", "补测试")))
                .artifactMemories(List.of(
                        artifact("a1", "proposal.md"),
                        artifact("a2", "design.md"),
                        artifact("a3", "tasks.md")))
                .build();

        SessionMemoryView budgetedView = policy.apply(rawView);

        Assert.assertNotNull(budgetedView);
        Assert.assertNotNull(budgetedView.getInjectionText());
        Assert.assertTrue(budgetedView.getInjectionText().length() <= 180);
        Assert.assertTrue(budgetedView.getTaskMemories().size() >= 1);
        Assert.assertTrue(budgetedView.getFactMemories().size() >= 1);
    }

    @Test
    public void shouldReturnEmptyPromptWhenNoMemoryAvailable() {
        MemoryInjectionBudgetPolicy policy = new MemoryInjectionBudgetPolicy(2, 2, 2, 2, 180);

        SessionMemoryView budgetedView = policy.apply(SessionMemoryView.builder()
                .sessionId("session-empty")
                .build());

        Assert.assertNotNull(budgetedView);
        Assert.assertEquals("", budgetedView.getInjectionText());
    }

    private FactMemoryItem fact(String id, String summary) {
        return FactMemoryItem.builder()
                .memoryId(id)
                .sessionId("session-budget")
                .sourceType("run")
                .sourceId(id)
                .factType("run_summary")
                .factSummary(summary)
                .evidenceSummary("evidence")
                .confidence(80)
                .createdAt(Instant.now())
                .build();
    }

    private TaskMemoryItem task(String id, String summary, String nextAction) {
        return TaskMemoryItem.builder()
                .memoryId(id)
                .sessionId("session-budget")
                .runId("run-budget")
                .taskType("run_progress")
                .taskSummary(summary)
                .progressStatus("COMPLETED")
                .nextAction(nextAction)
                .createdAt(Instant.now())
                .build();
    }

    private ArtifactMemoryItem artifact(String id, String name) {
        return ArtifactMemoryItem.builder()
                .memoryId(id)
                .sessionId("session-budget")
                .runId("run-budget")
                .artifactId(id)
                .artifactType("file_ref")
                .artifactName(name)
                .storageRef("/tmp/" + name)
                .usageSummary("重要产物")
                .createdAt(Instant.now())
                .build();
    }
}
