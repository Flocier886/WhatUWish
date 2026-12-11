package com.flocier.domain.agent.runtime.agent.react;

import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;

import java.util.List;
import java.util.Map;

/** 协作对象单测共用的最小工具任务/结果构造器。 */
final class ToolTaskTestFixtures {

    private ToolTaskTestFixtures() {
    }

    static ToolTaskEntry entry(String userId, String runId, long sequence) {
        return new ToolTaskEntry(new TestTask(userId, runId), sequence);
    }

    static ToolExecutionResult success() {
        return ToolExecutionResult.builder()
                .toolName("test_tool")
                .success(true)
                .status("success")
                .llmObservation("ok")
                .arguments(Map.of())
                .metadata(Map.of())
                .build();
    }

    static ToolExecutionResult cancelled() {
        return ToolExecutionResult.builder()
                .toolName("test_tool")
                .success(false)
                .status("cancelled")
                .errorCode("RUN_CANCELLED")
                .llmObservation("已取消，未执行。")
                .arguments(Map.of())
                .metadata(Map.of())
                .ledgerFacts(List.of())
                .artifactRefs(List.of())
                .build();
    }

    static ToolExecutionResult rejected(String code, String message) {
        return ToolExecutionResult.builder()
                .toolName("test_tool")
                .success(false)
                .status("failed")
                .errorCode(code)
                .errorMessage(message)
                .llmObservation(message)
                .arguments(Map.of())
                .metadata(Map.of())
                .build();
    }

    private static final class TestTask implements ReActToolBatchExecutor.ToolTask {
        private final String userId;
        private final String runId;

        private TestTask(String userId, String runId) {
            this.userId = userId;
            this.runId = runId;
        }

        @Override public String userId() { return userId; }
        @Override public String runId() { return runId; }
        @Override public String traceId() { return runId == null ? null : "trace-" + runId; }
        @Override public ToolExecutionResult execute() { return success(); }
        @Override public ToolExecutionResult cancelled() { return ToolTaskTestFixtures.cancelled(); }
        @Override public ToolExecutionResult rejected(String code, String message) {
            return ToolTaskTestFixtures.rejected(code, message);
        }
    }
}
