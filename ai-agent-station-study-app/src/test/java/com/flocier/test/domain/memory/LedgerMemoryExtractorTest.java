package com.flocier.test.domain.memory;

import com.flocier.domain.agent.model.entity.LedgerMemoryBuildCommandEntity;
import com.flocier.domain.agent.model.entity.SessionMemoryView;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.llm.message.LlmMessage;
import com.flocier.domain.agent.runtime.llm.message.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.message.LlmRequest;
import com.flocier.domain.agent.runtime.llm.response.LlmResponse;
import com.flocier.domain.agent.runtime.llm.response.LlmUsage;
import com.flocier.domain.agent.runtime.memory.LedgerMemoryExtractor;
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

public class LedgerMemoryExtractorTest {

    @Test
    public void shouldExtractSessionFactsTasksAndArtifactsFromLedger() {
        InMemorySessionLedgerRepository sessionRepository = new InMemorySessionLedgerRepository();
        InMemoryRunLedgerRepository runRepository = new InMemoryRunLedgerRepository();
        InMemoryLlmInvocationLedgerRepository llmRepository = new InMemoryLlmInvocationLedgerRepository();
        InMemoryToolInvocationLedgerRepository toolRepository = new InMemoryToolInvocationLedgerRepository();
        InMemoryArtifactLedgerRepository artifactRepository = new InMemoryArtifactLedgerRepository();

        LedgerRecordingService recordingService = new LedgerRecordingService(
                sessionRepository, runRepository, llmRepository, toolRepository, artifactRepository
        );
        LedgerQueryService queryService = new LedgerQueryService(
                sessionRepository, runRepository, llmRepository, toolRepository, artifactRepository
        );
        LedgerMemoryExtractor extractor = new LedgerMemoryExtractor(queryService);

        AgentContext context = AgentContext.builder()
                .requestId("req-memory-ledger")
                .sessionId("session-memory-ledger")
                .traceId("trace-memory-ledger")
                .currentStep(1)
                .result("最终已经完成账本记忆接入")
                .query("请继续开发 memory 模块")
                .task("请继续开发 memory 模块")
                .build();
        context.setAttribute("runId", "run-memory-ledger");

        recordingService.recordRunStarted(context, "agent-memory", "workflow");

        LlmRequest llmRequest = LlmRequest.builder()
                .model("gpt-4o-mini")
                .messages(List.of(LlmMessage.builder()
                        .role(LlmMessageRole.USER)
                        .content("请总结当前进展")
                        .build()))
                .attributes(Map.of(
                        "requestId", "req-memory-ledger",
                        "sessionId", "session-memory-ledger",
                        "traceId", "trace-memory-ledger",
                        "runId", "run-memory-ledger",
                        "scene", "summary",
                        "step", 1
                ))
                .build();
        LlmResponse llmResponse = LlmResponse.builder()
                .model("gpt-4o-mini")
                .provider("default-openai")
                .text("当前已经完成账本落库，下一步应继续实现记忆注入与预算控制。")
                .finishReason("stop")
                .usage(LlmUsage.builder().promptTokens(12).completionTokens(18).totalTokens(30).build())
                .build();
        recordingService.recordLlmCall(llmRequest, llmResponse);

        ToolInvokeRequest toolInvokeRequest = ToolInvokeRequest.builder()
                .toolName("echo_tool")
                .toolCallId("call-memory-1")
                .arguments(Map.of("message", "任务推进到记忆预算控制"))
                .requestId("req-memory-ledger")
                .sessionId("session-memory-ledger")
                .step(1)
                .build();
        ToolExecutionResult toolExecutionResult = ToolExecutionResult.builder()
                .toolName("echo_tool")
                .toolCallId("call-memory-1")
                .sourceType("java")
                .success(true)
                .status("SUCCESS")
                .outputText("任务推进到记忆预算控制")
                .finishedAt(Instant.now())
                .durationMs(10L)
                .build();
        recordingService.recordToolCall(context, toolInvokeRequest, toolExecutionResult);
        recordingService.recordRunFinished(context, "COMPLETED", "当前已经完成账本落库，下一步实现记忆注入预算控制", null, null);

        SessionMemoryView memoryView = extractor.extract(LedgerMemoryBuildCommandEntity.builder()
                .sessionId("session-memory-ledger")
                .currentRunId("run-other")
                .currentRequestId("req-current")
                .build());

        Assert.assertNotNull(memoryView);
        Assert.assertEquals("session-memory-ledger", memoryView.getSessionId());
        Assert.assertFalse(memoryView.getRecentRunSummaries().isEmpty());
        Assert.assertFalse(memoryView.getFactMemories().isEmpty());
        Assert.assertFalse(memoryView.getTaskMemories().isEmpty());
        Assert.assertFalse(memoryView.getArtifactMemories().isEmpty());
        Assert.assertTrue(memoryView.getSessionSummary().contains("最近问题") || memoryView.getSessionSummary().contains("最近结论"));
    }
}
