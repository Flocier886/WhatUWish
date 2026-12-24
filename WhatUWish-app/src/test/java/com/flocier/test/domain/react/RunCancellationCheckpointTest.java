package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.RuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.RunCancelledException;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.react.prompt.ReactPromptTemplateRenderer;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolRunner;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.llm.LLM;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.domain.agent.runtime.memory.injection.SessionContextCompactionService;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/** 停止信号在循环、模型前后与工具派发前后的检查点行为。 */
public class RunCancellationCheckpointTest {

    @Test
    public void cancelledBeforeLoopNeverCallsModel() {
        LLM llm = Mockito.mock(LLM.class);
        AgentContext context = context();
        context.setCancellationToken(() -> true);

        assertCancelled(() -> agent(llm).run(context));

        Mockito.verifyNoInteractions(llm);
    }

    @Test
    public void cancelledWhileModelIsRunningDiscardsResponseAndDoesNotPersistAssistant() {
        LLM llm = Mockito.mock(LLM.class);
        AtomicBoolean cancelled = new AtomicBoolean(false);
        Mockito.when(llm.toolAsk(Mockito.any())).thenAnswer(invocation -> {
            cancelled.set(true);
            return ToolAskResponse.builder().completed(true).thought("这次回答必须被丢弃").build();
        });
        AgentContext context = context();
        context.setCancellationToken(cancelled::get);

        assertCancelled(() -> agent(llm).run(context));

        Mockito.verify(llm, Mockito.times(1)).toolAsk(Mockito.any());
        assertTrue(context.getMemory().stream()
                .noneMatch(message -> message.getRole() == LlmMessageRole.ASSISTANT));
    }

    @Test
    public void cancelledBeforeToolDispatchPairsEveryToolCallWithCancelledObservation() {
        LLM llm = Mockito.mock(LLM.class);
        ToolRunner toolRunner = Mockito.mock(ToolRunner.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(ToolAskResponse.builder().thought("调用两个工具")
                .toolCalls(List.of(call("call-a", "tool_a"), call("call-b", "tool_b"))).build());
        AtomicInteger checks = new AtomicInteger();
        AgentContext context = context();
        // 循环 + think 内三次检查通过，进入 act 派发前的第五次检查时已取消。
        context.setCancellationToken(() -> checks.incrementAndGet() > 4);

        assertCancelled(() -> agent(llm, toolRunner).run(context));

        Mockito.verify(llm, Mockito.times(1)).toolAsk(Mockito.any());
        Mockito.verifyNoInteractions(toolRunner);
        List<LlmMessage> toolMessages = context.getMemory().stream()
                .filter(message -> message.getRole() == LlmMessageRole.TOOL).toList();
        assertEquals(List.of("call-a", "call-b"),
                toolMessages.stream().map(LlmMessage::getToolCallId).toList());
        assertTrue(toolMessages.stream().allMatch(message -> "已取消，未执行。".equals(message.getContent())));
    }

    @Test
    public void cancelledAfterDispatchJoinsRunningToolsButStartsNoNewWork() {
        LLM llm = Mockito.mock(LLM.class);
        // 默认 prepare 仍要返回真实 PreparedToolExecution，才能走到执行单元检查点。
        ToolRunner toolRunner = Mockito.mock(ToolRunner.class, Mockito.CALLS_REAL_METHODS);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(ToolAskResponse.builder().thought("调用两个工具")
                .toolCalls(List.of(call("call-a", "tool_a"), call("call-b", "tool_b"))).build());
        AtomicInteger checks = new AtomicInteger();
        AgentContext context = context();
        // act 入口检查通过；每个工具执行单元开始前发现已取消，不再进入 ToolRunner。
        context.setCancellationToken(() -> checks.incrementAndGet() > 5);

        assertCancelled(() -> agent(llm, toolRunner).run(context));

        Mockito.verify(toolRunner, Mockito.never()).run(Mockito.any(), Mockito.any(), Mockito.any());
        Mockito.verify(toolRunner, Mockito.never()).execute(Mockito.any(), Mockito.any());
        List<LlmMessage> toolMessages = context.getMemory().stream()
                .filter(message -> message.getRole() == LlmMessageRole.TOOL).toList();
        assertEquals(2, toolMessages.size());
        assertTrue(toolMessages.stream().allMatch(message -> message.getContent().contains("已取消")));
        assertNotNull(context.getMemory());
    }

    private void assertCancelled(Runnable action) {
        try {
            action.run();
            fail("expected RunCancelledException");
        } catch (RunCancelledException expected) {
            // expected
        }
    }

    private ReActAgent agent(LLM llm) {
        return agent(llm, Mockito.mock(ToolRunner.class));
    }

    private ReActAgent agent(LLM llm, ToolRunner toolRunner) {
        ReactorConfig config = new ReactorConfig();
        ReflectionTestUtils.setField(config, "reactModelName", "test-model");
        RuntimeDependencies dependencies = Mockito.mock(RuntimeDependencies.class);
        Mockito.when(dependencies.reactorConfig()).thenReturn(config);
        ReActAgent agent = new ReActAgent();
        ReflectionTestUtils.setField(agent, "llm", llm);
        ReflectionTestUtils.setField(agent, "runtimeDependencies", dependencies);
        ReflectionTestUtils.setField(agent, "promptTemplateRenderer", new ReactPromptTemplateRenderer());
        ReflectionTestUtils.setField(agent, "toolRunner", toolRunner);
        SessionContextCompactionService compaction = Mockito.mock(SessionContextCompactionService.class);
        Mockito.when(compaction.applyIfNeeded(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any(),
                        Mockito.any(), Mockito.any(), Mockito.anyList()))
                .thenAnswer(invocation -> invocation.getArgument(6));
        ReflectionTestUtils.setField(agent, "contextCompactionService", compaction);
        return agent;
    }

    private AgentContext context() {
        AgentContext context = AgentContext.builder()
                .requestId("request-cancel-checkpoint")
                .sessionId("session-cancel-checkpoint")
                .query("请完成任务").task("请完成任务").maxStep(3).build();
        context.setToolCollection(new ToolCollection(List.of(tool("tool_b"), tool("tool_a"))));
        return context;
    }

    private ToolCall call(String id, String toolName) {
        return ToolCall.builder().id(id).type("function")
                .function(ToolCall.Function.builder().name(toolName).arguments("{}").build()).build();
    }

    private BaseTool tool(String name) {
        return new BaseTool() {
            @Override public String name() { return name; }
            @Override public String description() { return name; }
            @Override public Object params() { return Map.of(); }
            @Override public Object execute(Object input, AgentContext context) { return null; }
        };
    }

}
