package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.execution.ExecutionToolInvocation;
import com.flocier.domain.agent.ledger.model.execution.ToolLlmAssociation;
import com.flocier.domain.agent.ledger.model.replay.ReplayEntryMetadata;
import com.flocier.domain.agent.ledger.model.replay.RunReplayTimeline;
import com.flocier.domain.agent.ledger.model.replay.ToolReplayEntry;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.ledger.service.replay.DefaultToolReplayProjector;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.RuntimeEventToolPresentation;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeReplayProjection;
import com.flocier.domain.agent.runtime.event.ToolResultPayload;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** T-20261207-22：TOOL_RESULT 完整结果通道、截断、脱敏与 live/ledger/replay 同值。 */
public class T22ToolResultContractTest {

    @Test
    public void legacyConstructorsDefaultToNullAndNeverUseObservation() {
        ToolResultPayload payload = new ToolResultPayload("tool-1", "call-1", "llm-1", 1, 1,
                "workspace_read", "SUCCEEDED", "PERSISTED", "读取 outputs/a.md", "读取 outputs/a.md（2 行）",
                "模型 observation", null, null, List.of(), null);
        Assert.assertNull(payload.getToolResult());
        Assert.assertFalse(payload.isToolResultTruncated());

        ToolReplayEntry entry = new ToolReplayEntry(new ReplayEntryMetadata("tool:1", 1, Instant.EPOCH, "run-1", false),
                "llm-1", "tool-1", "call-1", 1, 1, "workspace_read", "SUCCESS", "PERSISTED",
                "读取 outputs/a.md", "读取 outputs/a.md（2 行）", "模型 observation", null, null,
                Instant.EPOCH, Instant.EPOCH, null);
        Assert.assertNull(entry.getToolResult());
        Assert.assertFalse(entry.isToolResultTruncated());
    }

    @Test
    public void liveLedgerReplayProjectorShareToolResult() {
        ToolExecutionResult result = result("workspace_read", Map.of(
                "path", "outputs/report.md", "content", "line1\nline2", "nextLine", 0), "MODEL_ONLY_OBSERVATION");
        ToolInvocationLedgerEntity ledger = record(result);

        ToolResultPayload live = (ToolResultPayload) new RuntimeEventMapper().toolResult(ledger, result).getPayload();
        ToolReplayEntry replay = new DefaultToolReplayProjector().project(
                ExecutionToolInvocation.builder().toolInvocation(ledger)
                        .association(ToolLlmAssociation.ORPHAN).artifacts(List.of()).build(), 1);

        Assert.assertNotNull(live.getToolResult());
        Assert.assertEquals(live.getToolResult(), replay.getToolResult());
        Assert.assertFalse(live.isToolResultTruncated());
        Assert.assertFalse(replay.isToolResultTruncated());
        Assert.assertTrue(live.getToolResult().contains("outputs/report.md"));
        Assert.assertFalse(live.getToolResult().contains("\n"));
        Assert.assertEquals("MODEL_ONLY_OBSERVATION", live.getObservation());

        Assert.assertTrue(ledger.getResponsePayloadJson().contains("\"result\""));
        Assert.assertTrue(ledger.getResponsePayloadJson().contains("\"llmObservation\""));
        Assert.assertEquals("MODEL_ONLY_OBSERVATION",
                com.alibaba.fastjson.JSON.parseObject(ledger.getResponsePayloadJson()).getString("llmObservation"));
    }

    @Test
    public void liveAndReplayMapperShareToolResult() {
        ToolReplayEntry entry = new ToolReplayEntry(new ReplayEntryMetadata("tool:1", 1, Instant.EPOCH, "run-1", false),
                "llm-1", "tool-1", "call-1", 1, 1, "workspace_read", "SUCCESS", "PERSISTED",
                "读取 outputs/a.md", "读取 outputs/a.md（2 行）", "{\"path\":\"outputs/a.md\"}", false,
                "observation", null, null, Instant.EPOCH, Instant.EPOCH, null);

        RuntimeReplayProjection projection = new RuntimeReplayEventMapper().project(run(),
                RunReplayTimeline.builder().runId("run-1").sessionId("session-1").entries(List.of(entry)).build());

        ToolResultPayload payload = projection.getEvents().stream()
                .filter(event -> event.getEventType() == RuntimeEventType.TOOL_RESULT)
                .map(event -> (ToolResultPayload) event.getPayload())
                .findFirst().orElseThrow();
        Assert.assertEquals("{\"path\":\"outputs/a.md\"}", payload.getToolResult());
        Assert.assertFalse(payload.isToolResultTruncated());
    }

    @Test
    public void legacyReplayWithoutResultStaysNull() {
        ToolInvocationLedgerEntity legacy = ToolInvocationLedgerEntity.builder()
                .toolInvocationId("ti-legacy").toolCallId("call-legacy").runId("run-1")
                .sessionId("session-1").requestId("request-1").toolName("workspace_read")
                .status("SUCCEEDED").startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH)
                .requestPayloadJson("{\"arguments\":{\"path\":\"outputs/a.md\"}}")
                .responsePayloadJson("{\"llmObservation\":\"legacy observation\"}")
                .ext(Map.of("resultSummary", "读取 outputs/a.md（2 行）")).build();

        ToolReplayEntry replay = new DefaultToolReplayProjector().project(
                ExecutionToolInvocation.builder().toolInvocation(legacy)
                        .association(ToolLlmAssociation.ORPHAN).artifacts(List.of()).build(), 1);

        Assert.assertNull(replay.getToolResult());
        Assert.assertEquals("legacy observation", replay.getObservation());
        Assert.assertEquals("读取 outputs/a.md（2 行）", replay.getResultSummary());
    }

    @Test
    public void oversizedResultTruncatesWithHintAndFlag() {
        String oversized = "x".repeat(RuntimeEventToolPresentation.MAX_TOOL_RESULT_CHARS + 2_000);
        ToolExecutionResult result = result("workspace_read", Map.of("content", oversized), "observation");
        ToolInvocationLedgerEntity ledger = record(result);

        ToolResultPayload live = (ToolResultPayload) new RuntimeEventMapper().toolResult(ledger, result).getPayload();
        ToolReplayEntry replay = new DefaultToolReplayProjector().project(
                ExecutionToolInvocation.builder().toolInvocation(ledger)
                        .association(ToolLlmAssociation.ORPHAN).artifacts(List.of()).build(), 1);

        Assert.assertTrue(live.isToolResultTruncated());
        Assert.assertTrue(replay.isToolResultTruncated());
        Assert.assertEquals(live.getToolResult(), replay.getToolResult());
        Assert.assertTrue(live.getToolResult().length() <= RuntimeEventToolPresentation.MAX_TOOL_RESULT_CHARS);
        Assert.assertTrue(live.getToolResult().contains("完整内容见文件或账本"));
        Assert.assertFalse(live.getToolResult().contains("\n"));
    }

    @Test
    public void toolResultRedactsStoragePathsArtifactIdsAndSecrets() {
        Map<String, Object> structured = new LinkedHashMap<>();
        structured.put("storageKey", "v1/artifacts/abc/content");
        structured.put("path", "C:\\Users\\alice\\secret\\report.md");
        structured.put("home", "/home/alice/app/report.md");
        structured.put("artifactId", "123e4567-e89b-12d3-a456-426614174000");
        structured.put("token", "super-secret-token");
        structured.put("note", "Authorization: Bearer abc.def.ghi");
        ToolExecutionResult result = result("workspace_read", structured, "observation");
        ToolInvocationLedgerEntity ledger = record(result);

        ToolResultPayload live = (ToolResultPayload) new RuntimeEventMapper().toolResult(ledger, result).getPayload();
        String text = live.getToolResult();

        Assert.assertNotNull(text);
        Assert.assertFalse(text.contains("v1/artifacts"));
        Assert.assertFalse(text.contains("alice"));
        Assert.assertFalse(text.contains("C:\\"));
        Assert.assertFalse(text.contains("/home/"));
        Assert.assertFalse(text.contains("123e4567-e89b-12d3-a456-426614174000"));
        Assert.assertFalse(text.contains("super-secret-token"));
        Assert.assertFalse(text.contains("Bearer abc.def.ghi"));
        Assert.assertTrue(text.contains("[内部定位]"));
        Assert.assertTrue(text.contains("[内部路径]"));
        Assert.assertTrue(text.contains("[产物]"));
        Assert.assertTrue(text.contains("[密钥]") || text.contains("[REDACTED]"));
    }

    @Test
    public void toolResultIsNotObservationCopy() {
        ToolExecutionResult result = result("workspace_read",
                Map.of("content", "DISPLAY_ONLY_SENTINEL"), "MODEL_ONLY_SENTINEL");
        ToolInvocationLedgerEntity ledger = record(result);

        ToolResultPayload live = (ToolResultPayload) new RuntimeEventMapper().toolResult(ledger, result).getPayload();

        Assert.assertTrue(live.getToolResult().contains("DISPLAY_ONLY_SENTINEL"));
        Assert.assertFalse(live.getToolResult().contains("MODEL_ONLY_SENTINEL"));
        Assert.assertEquals("MODEL_ONLY_SENTINEL", live.getObservation());
    }

    @Test
    public void fallbackWhenLedgerPayloadExistsWithoutResult() {
        ToolExecutionResult result = result("workspace_read", Map.of("path", "outputs/report.md"), "model");
        ToolInvocationLedgerEntity ledger = record(result);
        ledger.setResponsePayloadJson("{\"schemaVersion\":2,\"resultAvailable\":true,\"llmObservation\":\"model\"}");

        ToolResultPayload live = (ToolResultPayload) new RuntimeEventMapper().toolResult(ledger, result).getPayload();

        Assert.assertNotNull(live.getToolResult());
        Assert.assertTrue(live.getToolResult().contains("outputs/report.md"));
        Assert.assertFalse(live.getToolResult().startsWith("{\"text\""));
    }

    @Test
    public void singleTextFieldCanonicalIsUnwrappedToBareText() {
        ToolExecutionResult result = ToolExecutionResult.builder()
                .toolName("artifact_save").toolCallId("call-1").sourceType("java")
                .success(true).status("success").structuredOutput(Map.of())
                .outputText("bare text").llmObservation("model")
                .startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).durationMs(1L).build();
        ToolInvocationLedgerEntity ledger = record(result);

        ToolResultPayload live = (ToolResultPayload) new RuntimeEventMapper().toolResult(ledger, result).getPayload();

        Assert.assertEquals("bare text", live.getToolResult());
        Assert.assertEquals("bare text", RuntimeEventToolPresentation.toolResult(Map.of("text", "bare text")).text());
        Assert.assertTrue(RuntimeEventToolPresentation.toolResult(Map.of("text", "x", "path", "a")).text()
                .contains("\"text\""));
    }

    private ToolInvocationLedgerEntity record(ToolExecutionResult result) {
        LedgerRecordingService recording = new LedgerRecordingService(
                new InMemorySessionLedgerRepository(), new InMemoryRunLedgerRepository(),
                new InMemoryLlmInvocationLedgerRepository(), new InMemoryToolInvocationLedgerRepository(),
                new InMemoryArtifactLedgerRepository());
        AgentContext context = AgentContext.builder().sessionId("session-1").requestId("request-1")
                .traceId("trace-1").currentStep(1).build();
        context.setAttribute("runId", "run-1");
        ToolInvokeRequest request = ToolInvokeRequest.builder().toolName(result.getToolName())
                .toolCallId("call-1").step(1).arguments(Map.of("path", "outputs/report.md")).build();
        return recording.recordToolCall(context, request, result);
    }

    private ToolExecutionResult result(String toolName, Map<String, Object> structured, String observation) {
        return ToolExecutionResult.builder()
                .toolName(toolName).toolCallId("call-1").sourceType("java")
                .success(true).status("success")
                .structuredOutput(structured)
                .llmObservation(observation)
                .startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).durationMs(1L).build();
    }

    private RunLedgerEntity run() {
        return RunLedgerEntity.builder().runId("run-1").sessionId("session-1").requestId("request-1")
                .agentId("react-runtime").status("COMPLETED").summary("done")
                .startedAt(Instant.EPOCH).finishedAt(Instant.EPOCH).build();
    }
}
