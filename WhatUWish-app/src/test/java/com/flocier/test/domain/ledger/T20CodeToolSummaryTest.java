package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.execution.ExecutionToolInvocation;
import com.flocier.domain.agent.ledger.model.execution.ToolLlmAssociation;
import com.flocier.domain.agent.ledger.model.replay.ToolReplayEntry;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.ledger.service.replay.DefaultToolReplayProjector;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.ToolEventSummary;
import com.flocier.domain.agent.runtime.event.ToolResultPayload;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/** T-20261207-20：代码工具受控结果摘要的边界、脱敏与 live/ledger/replay 同值。 */
public class T20CodeToolSummaryTest {

    @Test
    public void codeExecutionSuccessUsesExitZeroAndFirstStdoutLine() {
        Assert.assertEquals("执行完成 · 退出码 0 · total 42",
                summary("code_execution", true, Map.of(
                        "executionStatus", "success", "stdout", "total 42\nrows 3", "stderr", ""), List.of()));
    }

    @Test
    public void bashSuccessUsesRealExitCodeAndSkipsBlankStdoutLines() {
        Assert.assertEquals("执行完成 · 退出码 0 · file-a.txt",
                summary("bash", true, Map.of(
                        "exitCode", 0, "stdout", " \n\t\nfile-a.txt\nfile-b.txt", "stderr", "",
                        "timedOut", false, "truncated", false), List.of()));
    }

    @Test
    public void successWithoutStdoutFallsBackToArtifactCountOrNoOutput() {
        List<Map<String, Object>> files = List.of(
                Map.of("fileName", "chart.png"), Map.of("fileName", "data.csv"));
        Assert.assertEquals("执行完成 · 退出码 0 · 生成 2 个文件",
                summary("code_execution", true, Map.of("executionStatus", "success", "stdout", ""), files));
        Assert.assertEquals("执行完成 · 退出码 0 · 无输出",
                summary("code_execution", true, Map.of("executionStatus", "success", "stdout", ""), List.of()));
        Assert.assertEquals("执行完成 · 退出码 0 · 生成 1 个文件",
                summary("bash", true, Map.of("exitCode", 0, "stdout", ""), files.subList(0, 1)));
    }

    @Test
    public void failureUsesExitCodeAndLastNonStackLine() {
        String stderr = "Traceback (most recent call last):\n"
                + "  File \"D:\\\\Users\\\\alice\\\\app\\\\main.py\", line 7, in <module>\n"
                + "    raise RuntimeError('boom')\n"
                + "RuntimeError: cannot read C:\\\\Users\\\\alice\\\\secret\\\\data.csv";
        String result = summary("bash", false, Map.of(
                "exitCode", 1, "stdout", "", "stderr", stderr, "timedOut", false), List.of());

        Assert.assertEquals("执行失败 · 退出码 1 · RuntimeError: cannot read [内部路径]", result);
        Assert.assertFalse(result.contains("Traceback"));
        Assert.assertFalse(result.contains("File \""));
        Assert.assertFalse(result.contains("alice"));
        Assert.assertFalse(result.contains("main.py"));
    }

    @Test
    public void failureHelperUsesControlledErrorAndNeverLeaksPaths() {
        Assert.assertEquals("执行失败 · ModuleNotFoundError: No module named 'pandas'",
                summary("code_execution", false, Map.of(
                        "executionStatus", "failed", "stdout", "",
                        "errorCode", "CODE_EXECUTION_ERROR",
                        "error", "Traceback (most recent call last):\n"
                                + "  File \"/home/alice/run.py\", line 2, in <module>\n"
                                + "ModuleNotFoundError: No module named 'pandas'"), List.of()));
        Assert.assertEquals("执行失败 · 执行超时",
                summary("bash", false, Map.of("timedOut", true, "stdout", "", "stderr", ""), List.of()));
        Assert.assertEquals("执行失败 · 退出码 127 · bash: line 1: [命令]: command not found",
                summary("bash", false, Map.of(
                        "exitCode", 127, "stdout", "",
                        "stderr", "bash: line 1: rm -rf /tmp/secret: command not found"), List.of()));
    }

    @Test
    public void codeInterpreterUsesStepsOnSuccessAndErrorCodeOnFailure() {
        Assert.assertEquals("执行完成 · 3 步 · 无输出",
                summary("code_interpreter", true, Map.of("stepCount", 3, "durationMs", 1200), List.of()));
        Assert.assertEquals("执行失败 · interpreter_error",
                summary("code_interpreter", false, Map.of("errorCode", "interpreter_error"), List.of()));
    }

    @Test
    public void overlongMultilineAndAnsiStdoutStaySingleLineBoundedAndRedacted() {
        String stdout = "\u001B[31m" + "x".repeat(120) + "\u001B[0m\nsecond line";
        String result = summary("code_execution", true, Map.of("executionStatus", "success", "stdout", stdout),
                List.of());

        Assert.assertTrue(result.length() <= 80);
        Assert.assertFalse(result.contains("\n"));
        Assert.assertFalse(result.contains("second line"));
        Assert.assertFalse(result.contains("\u001B"));
        Assert.assertTrue(result.startsWith("执行完成 · 退出码 0 · "));
        Assert.assertTrue(result.endsWith("…"));

        Assert.assertEquals("执行完成 · 退出码 0 · saved to [内部路径]",
                summary("bash", true, Map.of("exitCode", 0, "stdout", "saved to /home/alice/output/report.txt"),
                        List.of()));
        String storage = summary("code_execution", true, Map.of(
                "executionStatus", "success", "stdout", "storageKey=v1/artifacts/abc/content"), List.of());
        Assert.assertFalse(storage.contains("storageKey"));
        Assert.assertFalse(storage.contains("v1/artifacts"));
    }

    @Test
    public void cancelledCodeToolGetsControlledSummary() {
        Assert.assertEquals("执行已取消 · 生成 1 个文件",
                ToolEventSummary.result("bash", "cancelled", false,
                        Map.of("exitCode", 130, "stdout", "partial"), List.of(Map.of("fileName", "part.txt"))));
    }

    @Test
    public void liveLedgerAndReplayShareCodeSuccessSummary() {
        LedgerRecordingService recording = newRecording();
        ToolInvocationLedgerEntity ledger = recording.recordToolCall(context(), request("code_execution",
                Map.of("source", "print('total 42')")), result("code_execution", true, "success",
                Map.of("executionStatus", "success", "stdout", "total 42\nrows 3", "stderr", ""),
                "observation text must not be parsed"));

        assertLiveReplayEqual(ledger, "执行完成 · 退出码 0 · total 42");
    }

    @Test
    public void liveLedgerAndReplayShareCodeFailureSummary() {
        LedgerRecordingService recording = newRecording();
        ToolInvocationLedgerEntity ledger = recording.recordToolCall(context(), request("bash",
                        Map.of("command", "cat missing.txt")),
                result("bash", false, "failed", Map.of(
                        "exitCode", 1, "stdout", "",
                        "stderr", "cat: missing.txt: No such file or directory"), "cat: missing.txt: No such file"));

        assertLiveReplayEqual(ledger, "执行失败 · 退出码 1 · cat: missing.txt: No such file or directory");
    }

    @Test
    public void nonCodeFailureStillHasNullSummary() {
        Assert.assertNull(ToolEventSummary.result("workspace_read", "failed", false,
                Map.of("path", "outputs/a.md"), List.of()));
    }

    private void assertLiveReplayEqual(ToolInvocationLedgerEntity ledger, String expected) {
        String persisted = String.valueOf(ledger.getExt().get("resultSummary"));
        RuntimeEventDraft draft = new RuntimeEventMapper().toolResult(ledger,
                result(ledger.getToolName(), !"FAILED".equalsIgnoreCase(ledger.getStatus()), ledger.getStatus(),
                        Map.of(), ""));
        ToolResultPayload live = (ToolResultPayload) draft.getPayload();
        ToolReplayEntry replay = new DefaultToolReplayProjector().project(
                ExecutionToolInvocation.builder().toolInvocation(ledger)
                        .association(ToolLlmAssociation.ORPHAN).artifacts(List.of()).build(), 1);

        Assert.assertEquals(expected, persisted);
        Assert.assertEquals(persisted, live.getResultSummary());
        Assert.assertEquals(persisted, replay.getResultSummary());
        Assert.assertTrue(persisted.length() <= 80);
        Assert.assertFalse(persisted.contains("\n"));
    }

    private String summary(String toolName, boolean success, Map<String, Object> structured,
                           List<Map<String, Object>> artifacts) {
        return ToolEventSummary.result(toolName, success ? "success" : "failed", success, structured, artifacts);
    }

    private LedgerRecordingService newRecording() {
        return new LedgerRecordingService(
                new InMemorySessionLedgerRepository(), new InMemoryRunLedgerRepository(),
                new InMemoryLlmInvocationLedgerRepository(), new InMemoryToolInvocationLedgerRepository(),
                new InMemoryArtifactLedgerRepository());
    }

    private AgentContext context() {
        AgentContext context = AgentContext.builder().sessionId("session-1").requestId("request-1")
                .traceId("trace-1").currentStep(1).build();
        context.setAttribute("runId", "run-1");
        return context;
    }

    private ToolInvokeRequest request(String toolName, Map<String, Object> arguments) {
        return ToolInvokeRequest.builder().toolName(toolName).toolCallId("call-1")
                .step(1).arguments(arguments).build();
    }

    private ToolExecutionResult result(String toolName, boolean success, String status,
                                       Map<String, Object> structured, String observation) {
        return ToolExecutionResult.builder()
                .toolName(toolName).toolCallId("call-1").sourceType("python")
                .success(success).status(status)
                .structuredOutput(structured)
                .llmObservation(observation)
                .startedAt(Instant.now()).finishedAt(Instant.now()).durationMs(5L).build();
    }
}
