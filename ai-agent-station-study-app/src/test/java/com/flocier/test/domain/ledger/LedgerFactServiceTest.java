package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.llm.message.LlmMessage;
import com.flocier.domain.agent.runtime.llm.message.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.message.LlmRequest;
import com.flocier.domain.agent.runtime.llm.response.LlmResponse;
import com.flocier.domain.agent.runtime.llm.response.LlmUsage;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.domain.ledger.model.entity.LedgerRunView;
import com.flocier.domain.ledger.model.entity.LedgerFactEntity;
import com.flocier.domain.ledger.model.entity.LedgerFactQueryEntity;
import com.flocier.domain.ledger.model.vo.FactType;
import com.flocier.domain.ledger.service.LedgerFactService;
import com.flocier.domain.ledger.service.LedgerQueryService;
import com.flocier.domain.ledger.service.LedgerRecordingService;
import com.flocier.infrastructure.persistent.memory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.persistent.memory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.persistent.memory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.persistent.memory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.persistent.memory.InMemoryToolInvocationLedgerRepository;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;

public class LedgerFactServiceTest {

    private LedgerFactService newService() {
        InMemorySessionLedgerRepository sessionRepository = new InMemorySessionLedgerRepository();
        InMemoryRunLedgerRepository runRepository = new InMemoryRunLedgerRepository();
        InMemoryLlmInvocationLedgerRepository llmRepository = new InMemoryLlmInvocationLedgerRepository();
        InMemoryToolInvocationLedgerRepository toolRepository = new InMemoryToolInvocationLedgerRepository();
        InMemoryArtifactLedgerRepository artifactRepository = new InMemoryArtifactLedgerRepository();
        LedgerRecordingService recordingService = new LedgerRecordingService(
                sessionRepository,
                runRepository,
                llmRepository,
                toolRepository,
                artifactRepository
        );
        LedgerQueryService queryService = new LedgerQueryService(
                sessionRepository,
                runRepository,
                llmRepository,
                toolRepository,
                artifactRepository
        );
        return new LedgerFactService(recordingService, queryService);
    }

    @Test
    public void shouldRecordToolFactAndQueryByTrace() {
        LedgerFactService service = newService();
        AgentContext context = AgentContext.builder()
                .requestId("req-1")
                .sessionId("session-1")
                .traceId("trace-1")
                .currentStep(2)
                .build();
        context.setAttribute("runId", "run-1");
        service.recordRunStarted(context, "agent-1", "test");
        ToolInvokeRequest request = ToolInvokeRequest.builder()
                .toolName("echo_tool")
                .toolCallId("call-1")
                .arguments(Map.of("message", "hello"))
                .requestId("req-1")
                .sessionId("session-1")
                .step(2)
                .build();
        ToolExecutionResult result = ToolExecutionResult.builder()
                .toolName("echo_tool")
                .toolCallId("call-1")
                .sourceType("java")
                .success(true)
                .status("success")
                .outputText("hello")
                .finishedAt(Instant.now())
                .durationMs(12L)
                .build();

        service.recordToolCall(context, request, result);

        List<LedgerFactEntity> facts = service.query(LedgerFactQueryEntity.builder()
                .traceId("trace-1")
                .factType(FactType.TOOL_CALL)
                .build());

        Assert.assertEquals(1, facts.size());
        Assert.assertEquals(FactType.TOOL_CALL, facts.get(0).getFactType());
        Assert.assertEquals("echo_tool", facts.get(0).getComponentCode());
        Assert.assertEquals("session-1", facts.get(0).getSessionId());
    }

    @Test
    public void shouldRecordLlmFactWithUsage() {
        LedgerFactService service = newService();
        LlmRequest request = LlmRequest.builder()
                .model("gpt-4o-mini")
                .messages(List.of(LlmMessage.builder()
                        .role(LlmMessageRole.USER)
                        .content("hello")
                        .build()))
                .attributes(Map.of(
                        "requestId", "req-2",
                        "sessionId", "session-2",
                        "traceId", "trace-2",
                        "scene", "summary",
                        "step", 3
                ))
                .build();
        LlmResponse response = LlmResponse.builder()
                .model("gpt-4o-mini")
                .provider("default-openai")
                .text("hi")
                .finishReason("stop")
                .usage(LlmUsage.builder().promptTokens(10).completionTokens(12).totalTokens(22).build())
                .build();

        service.recordLlmCall(request, response);

        List<LedgerFactEntity> facts = service.query(LedgerFactQueryEntity.builder()
                .traceId("trace-2")
                .factType(FactType.LLM_CALL)
                .build());

        Assert.assertEquals(1, facts.size());
        Assert.assertEquals(Long.valueOf(22), facts.get(0).getUsageQuantity());
        Assert.assertEquals("default-openai", facts.get(0).getProviderCode());
        Assert.assertEquals("gpt-4o-mini", facts.get(0).getComponentCode());
    }

    @Test
    public void shouldKeepMultipleToolAskRecordsWithinSameStepWhenLlmCallIdDiffers() {
        LedgerFactService service = newService();

        ToolAskRequest firstRequest = ToolAskRequest.builder()
                .model("gpt-4o-mini")
                .attributes(Map.of(
                        "requestId", "req-tool-ask",
                        "sessionId", "session-tool-ask",
                        "traceId", "trace-tool-ask",
                        "runId", "run-tool-ask",
                        "scene", "react_tool_ask",
                        "step", 2,
                        "llmCallId", "tool-ask-call-1"
                ))
                .build();
        ToolAskRequest secondRequest = ToolAskRequest.builder()
                .model("gpt-4o-mini")
                .attributes(Map.of(
                        "requestId", "req-tool-ask",
                        "sessionId", "session-tool-ask",
                        "traceId", "trace-tool-ask",
                        "runId", "run-tool-ask",
                        "scene", "react_tool_ask",
                        "step", 2,
                        "llmCallId", "tool-ask-call-2"
                ))
                .build();
        ToolAskResponse response = ToolAskResponse.builder()
                .model("gpt-4o-mini")
                .provider("default-openai")
                .thought("继续执行")
                .build();

        service.recordToolAsk(firstRequest, response);
        service.recordToolAsk(secondRequest, response);

        List<LedgerFactEntity> facts = service.query(LedgerFactQueryEntity.builder()
                .traceId("trace-tool-ask")
                .factType(FactType.LLM_CALL)
                .build());

        Assert.assertEquals(2, facts.size());
        Assert.assertTrue(String.valueOf(facts.get(0).getExt()).contains("llmCallId"));
        Assert.assertTrue(String.valueOf(facts.get(1).getExt()).contains("llmCallId"));
    }

    @Test
    public void shouldBuildRunViewWithArtifacts() {
        InMemorySessionLedgerRepository sessionRepository = new InMemorySessionLedgerRepository();
        InMemoryRunLedgerRepository runRepository = new InMemoryRunLedgerRepository();
        InMemoryLlmInvocationLedgerRepository llmRepository = new InMemoryLlmInvocationLedgerRepository();
        InMemoryToolInvocationLedgerRepository toolRepository = new InMemoryToolInvocationLedgerRepository();
        InMemoryArtifactLedgerRepository artifactRepository = new InMemoryArtifactLedgerRepository();
        LedgerRecordingService recordingService = new LedgerRecordingService(
                sessionRepository,
                runRepository,
                llmRepository,
                toolRepository,
                artifactRepository
        );
        LedgerQueryService queryService = new LedgerQueryService(
                sessionRepository,
                runRepository,
                llmRepository,
                toolRepository,
                artifactRepository
        );

        AgentContext context = AgentContext.builder()
                .requestId("req-3")
                .sessionId("session-3")
                .traceId("trace-3")
                .currentStep(1)
                .result("final result")
                .build();
        context.setAttribute("runId", "run-3");
        recordingService.recordRunStarted(context, "agent-3", "workflow");
        recordingService.recordRunFinished(context, "COMPLETED", "done", null, null);

        ToolInvokeRequest request = ToolInvokeRequest.builder()
                .toolName("file_tool")
                .toolCallId("call-3")
                .arguments(Map.of("path", "/tmp/a.txt"))
                .requestId("req-3")
                .sessionId("session-3")
                .step(1)
                .build();
        ToolExecutionResult result = ToolExecutionResult.builder()
                .toolName("file_tool")
                .toolCallId("call-3")
                .sourceType("java")
                .success(true)
                .status("success")
                .outputText("created")
                .finishedAt(Instant.now())
                .durationMs(20L)
                .build();
        recordingService.recordToolCall(context, request, result);

        LedgerRunView runView = queryService.queryRunView("run-3").orElse(null);
        Assert.assertNotNull(runView);
        Assert.assertNotNull(runView.getSession());
        Assert.assertNotNull(runView.getRun());
        Assert.assertEquals("run-3", runView.getRun().getRunId());
        Assert.assertEquals("session-3", runView.getSession().getSessionId());
        Assert.assertEquals(1, runView.getToolInvocations().size());
        Assert.assertEquals(1, runView.getArtifacts().size());
    }

    @Test
    public void shouldKeepToolOwnedProtocolFieldsInToolLedgerExt() {
        InMemorySessionLedgerRepository sessionRepository = new InMemorySessionLedgerRepository();
        InMemoryRunLedgerRepository runRepository = new InMemoryRunLedgerRepository();
        InMemoryLlmInvocationLedgerRepository llmRepository = new InMemoryLlmInvocationLedgerRepository();
        InMemoryToolInvocationLedgerRepository toolRepository = new InMemoryToolInvocationLedgerRepository();
        InMemoryArtifactLedgerRepository artifactRepository = new InMemoryArtifactLedgerRepository();
        LedgerRecordingService recordingService = new LedgerRecordingService(
                sessionRepository,
                runRepository,
                llmRepository,
                toolRepository,
                artifactRepository
        );
        LedgerQueryService queryService = new LedgerQueryService(
                sessionRepository,
                runRepository,
                llmRepository,
                toolRepository,
                artifactRepository
        );

        AgentContext context = AgentContext.builder()
                .requestId("req-4")
                .sessionId("session-4")
                .traceId("trace-4")
                .currentStep(2)
                .build();
        context.setAttribute("runId", "run-4");
        recordingService.recordRunStarted(context, "agent-4", "react");

        ToolInvokeRequest request = ToolInvokeRequest.builder()
                .toolName("file_read")
                .toolCallId("call-4")
                .arguments(Map.of("path", "missing.txt"))
                .requestId("req-4")
                .sessionId("session-4")
                .step(2)
                .build();
        ToolExecutionResult result = ToolExecutionResult.builder()
                .toolName("file_read")
                .toolCallId("call-4")
                .sourceType("python")
                .success(false)
                .status("failed")
                .errorCode("file_not_found")
                .errorMessage("File not found: missing.txt")
                .outputText("file read failed")
                .llmObservation("文件读取失败：目标文件不存在。建议先调用 directory_list 或 file_search 确认真实路径。")
                .structuredOutput(Map.of(
                        "path", "missing.txt",
                        "matches", List.of()
                ))
                .ledgerFacts(List.of(Map.of(
                        "factType", "file_read_failed",
                        "failureType", "not_found"
                )))
                .artifactRefs(List.of("artifacts/missing-debug.txt"))
                .finishedAt(Instant.now())
                .durationMs(18L)
                .build();

        recordingService.recordToolCall(context, request, result);

        LedgerRunView runView = queryService.queryRunView("run-4").orElse(null);
        Assert.assertNotNull(runView);
        Assert.assertEquals(1, runView.getToolInvocations().size());
        Map<String, Object> ext = runView.getToolInvocations().get(0).getExt();
        Assert.assertEquals("文件读取失败：目标文件不存在。建议先调用 directory_list 或 file_search 确认真实路径。", ext.get("llmObservation"));
        Assert.assertTrue(String.valueOf(ext.get("structuredOutput")).contains("missing.txt"));
        Assert.assertTrue(String.valueOf(ext.get("ledgerFacts")).contains("file_read_failed"));
        Assert.assertTrue(String.valueOf(ext.get("artifactRefs")).contains("artifacts/missing-debug.txt"));
    }

    @Test
    public void shouldQueryRunByRequestIdAndKeepRunIdSeparatedFromSessionId() {
        InMemorySessionLedgerRepository sessionRepository = new InMemorySessionLedgerRepository();
        InMemoryRunLedgerRepository runRepository = new InMemoryRunLedgerRepository();
        InMemoryLlmInvocationLedgerRepository llmRepository = new InMemoryLlmInvocationLedgerRepository();
        InMemoryToolInvocationLedgerRepository toolRepository = new InMemoryToolInvocationLedgerRepository();
        InMemoryArtifactLedgerRepository artifactRepository = new InMemoryArtifactLedgerRepository();
        LedgerRecordingService recordingService = new LedgerRecordingService(
                sessionRepository,
                runRepository,
                llmRepository,
                toolRepository,
                artifactRepository
        );
        LedgerQueryService queryService = new LedgerQueryService(
                sessionRepository,
                runRepository,
                llmRepository,
                toolRepository,
                artifactRepository
        );

        AgentContext context = AgentContext.builder()
                .requestId("req-separated")
                .sessionId("session-shared")
                .traceId("trace-separated")
                .build();
        context.setAttribute("runId", "run-separated");

        recordingService.recordRunStarted(context, "agent-separated", "workflow");
        recordingService.recordRunFinished(context, "COMPLETED", "done", null, null);

        LedgerRunView runView = queryService.queryRunView("run-separated").orElse(null);
        Assert.assertNotNull(runView);
        Assert.assertEquals("run-separated", runView.getRun().getRunId());
        Assert.assertEquals("session-shared", runView.getRun().getSessionId());
        Assert.assertEquals("req-separated", runView.getRun().getRequestId());
        Assert.assertFalse(runView.getRun().getSessionId().equals(runView.getRun().getRunId()));

        Assert.assertEquals(
                1,
                queryService.queryRuns(com.flocier.domain.ledger.model.entity.LedgerRunQueryEntity.builder()
                        .requestId("req-separated")
                        .build()).size()
        );
        Assert.assertEquals(
                "run-separated",
                queryService.queryRuns(com.flocier.domain.ledger.model.entity.LedgerRunQueryEntity.builder()
                                .requestId("req-separated")
                                .build())
                        .get(0)
                        .getRunId()
        );
    }
}
