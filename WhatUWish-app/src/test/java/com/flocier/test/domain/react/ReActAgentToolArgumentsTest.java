package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.react.plan.ReactThinkResult;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.PreparedToolExecution;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolRunner;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import org.junit.Assert;
import org.junit.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

/** 参数 JSON 解析失败/截断时不得以空参数执行工具；合法 JSON 行为保持不变。 */
public class ReActAgentToolArgumentsTest {

    @Test
    public void malformedTruncatedArgumentsMustNotInvokeToolWithEmptyArguments() {
        RecordingToolRunner runner = new RecordingToolRunner();
        TestableReActAgent agent = agent(runner);
        AgentContext context = context("request-bad-json");
        ReactThinkResult thinkResult = ReactThinkResult.builder()
                .toolCalls(List.of(call("call-bad", "workspace_write",
                        "{\"path\":\"outputs/probe.md\",\"content\":\"未写完的正文")))
                .build();

        agent.invokeAct(context, thinkResult);

        Assert.assertEquals("畸形 JSON 不得进入 toolRunner.prepare", 0, runner.prepareCount.get());
        Assert.assertEquals("畸形 JSON 不得执行工具", 0, runner.executeCount.get());
        Assert.assertEquals(1, context.getToolExecutionResults().size());
        ToolExecutionResult result = context.getToolExecutionResults().get(0);
        Assert.assertFalse(result.isSuccess());
        Assert.assertEquals("call-bad", result.getToolCallId());
        Assert.assertEquals("invalid_tool_arguments", result.getErrorCode());
        Assert.assertTrue(result.getLlmObservation().contains("JSON"));
        Assert.assertTrue(result.getLlmObservation().contains("重试"));
        Assert.assertTrue(result.getLlmObservation().contains("拆分文件"));
        Map<?, ?> structured = (Map<?, ?>) result.getStructuredOutput();
        Assert.assertEquals(Boolean.TRUE, structured.get("retryable"));
        Assert.assertEquals(Boolean.FALSE, structured.get("truncated"));

        List<LlmMessage> toolMessages = context.getMemory().stream()
                .filter(message -> message.getRole() == LlmMessageRole.TOOL)
                .toList();
        Assert.assertEquals(1, toolMessages.size());
        Assert.assertEquals("call-bad", toolMessages.get(0).getToolCallId());
        Assert.assertTrue(toolMessages.get(0).getContent().contains("invalid_tool_arguments"));
        Assert.assertTrue(context.getLastObservation().contains("[call-bad] workspace_write"));
    }

    @Test
    public void lengthFinishReasonAddsTruncationGuidance() {
        RecordingToolRunner runner = new RecordingToolRunner();
        TestableReActAgent agent = agent(runner);
        AgentContext context = context("request-length");
        ReactThinkResult thinkResult = ReactThinkResult.builder()
                .finishReason("LENGTH")
                .toolCalls(List.of(call("call-truncated", "workspace_write",
                        "{\"path\":\"outputs/probe.md\",\"content\":\"被截断")))
                .build();

        agent.invokeAct(context, thinkResult);

        Assert.assertEquals(0, runner.executeCount.get());
        ToolExecutionResult result = context.getToolExecutionResults().get(0);
        Assert.assertEquals("call-truncated", result.getToolCallId());
        Assert.assertEquals("invalid_tool_arguments", result.getErrorCode());
        Assert.assertTrue(result.getLlmObservation().contains("finishReason=LENGTH"));
        Assert.assertTrue(result.getLlmObservation().contains("截断"));
        Assert.assertTrue(result.getLlmObservation().contains("分批写入"));
        Map<?, ?> structured = (Map<?, ?>) result.getStructuredOutput();
        Assert.assertEquals(Boolean.TRUE, structured.get("truncated"));
    }

    @Test
    public void validArgumentsStillReachToolRunnerUnchanged() {
        RecordingToolRunner runner = new RecordingToolRunner();
        TestableReActAgent agent = agent(runner);
        AgentContext context = context("request-valid");
        ReactThinkResult thinkResult = ReactThinkResult.builder()
                .finishReason("tool_calls")
                .toolCalls(List.of(call("call-ok", "workspace_write",
                        "{\"path\":\"outputs/probe.md\",\"content\":\"完整正文\"}")))
                .build();

        agent.invokeAct(context, thinkResult);

        Assert.assertEquals(1, runner.prepareCount.get());
        Assert.assertEquals(1, runner.executeCount.get());
        ToolInvokeRequest request = runner.lastRequest;
        Assert.assertEquals("call-ok", request.getToolCallId());
        Assert.assertEquals("outputs/probe.md", request.getArguments().get("path"));
        Assert.assertEquals("完整正文", request.getArguments().get("content"));
        ToolExecutionResult result = context.getToolExecutionResults().get(0);
        Assert.assertTrue(result.isSuccess());
        Assert.assertNull(result.getErrorCode());
        List<LlmMessage> toolMessages = context.getMemory().stream()
                .filter(message -> message.getRole() == LlmMessageRole.TOOL)
                .toList();
        Assert.assertEquals("call-ok", toolMessages.get(0).getToolCallId());
        Assert.assertEquals("tool ok", toolMessages.get(0).getContent());
    }

    private static TestableReActAgent agent(RecordingToolRunner runner) {
        TestableReActAgent agent = new TestableReActAgent();
        ReflectionTestUtils.setField(agent, "toolRunner", runner);
        return agent;
    }

    private static AgentContext context(String requestId) {
        AgentContext context = AgentContext.builder()
                .requestId(requestId)
                .sessionId("session-arguments")
                .currentStep(1)
                .toolCollection(new ToolCollection(List.of()))
                .build();
        context.setAttribute(ReActAgent.REACT_TRACE_KEY, new ArrayList<String>());
        return context;
    }

    private static ToolCall call(String id, String toolName, String argumentsJson) {
        return ToolCall.builder().id(id).type("function")
                .function(ToolCall.Function.builder().name(toolName).arguments(argumentsJson).build())
                .build();
    }

    private static final class TestableReActAgent extends ReActAgent {
        private void invokeAct(AgentContext context, ReactThinkResult thinkResult) {
            super.act(context, thinkResult);
        }
    }

    private static final class RecordingToolRunner implements ToolRunner {
        private final AtomicInteger prepareCount = new AtomicInteger();
        private final AtomicInteger executeCount = new AtomicInteger();
        private volatile ToolInvokeRequest lastRequest;

        @Override
        public ToolExecutionResult run(ToolCollection toolCollection, ToolInvokeRequest request, AgentContext context) {
            return execute(prepare(toolCollection, request, context), context);
        }

        @Override
        public PreparedToolExecution prepare(ToolCollection toolCollection, ToolInvokeRequest request, AgentContext context) {
            prepareCount.incrementAndGet();
            lastRequest = request;
            return PreparedToolExecution.ready(request, new TestTool(request.getToolName()), null, Instant.now());
        }

        @Override
        public ToolExecutionResult execute(PreparedToolExecution prepared, AgentContext context) {
            executeCount.incrementAndGet();
            return ToolExecutionResult.builder()
                    .toolName(prepared.getRequest().getToolName())
                    .toolCallId(prepared.getRequest().getToolCallId())
                    .success(true).status("success")
                    .llmObservation("tool ok")
                    .arguments(new java.util.LinkedHashMap<>(prepared.getRequest().getArguments()))
                    .metadata(Map.of())
                    .startedAt(prepared.getStartedAt()).finishedAt(Instant.now()).durationMs(1L)
                    .build();
        }
    }

    private record TestTool(String name) implements BaseTool {
        @Override public String description() { return name; }
        @Override public Object params() { return Map.of(); }
        @Override public Object execute(Object input, AgentContext context) { return null; }
    }
}
