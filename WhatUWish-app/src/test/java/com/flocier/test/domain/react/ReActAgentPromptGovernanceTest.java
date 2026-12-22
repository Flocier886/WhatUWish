package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.RuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.AgentContext;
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
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.domain.agent.runtime.memory.injection.SessionContextCompactionService;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Map;

/**
 * 固化 ReAct prompt 的实际组装契约（govern-react-prompt-injection）。
 *
 * <p>权威路径：SYSTEM 在 {@code ReActAgent.initialize} 只构建一次并通过属性复用；
 * USER 任务只追加一次；{@code lastThought}/{@code lastObservation} 由原生
 * ASSISTANT/TOOL 消息承载，不进入 prompt 模板变量。因此首轮没有 last* 字段，
 * 后续轮次各出现一次，不存在 prompt 变量与消息历史双写。</p>
 */
public class ReActAgentPromptGovernanceTest {

    private static final String TASK_MARKER = "TASK-GOVERNANCE-MARKER";
    private static final String MEMORY_PROMPT_MARKER = "MEMORY-PROMPT-GOVERNANCE-MARKER";
    private static final String THOUGHT_MARKER = "THOUGHT-GOVERNANCE-MARKER";
    private static final String OBSERVATION_MARKER = "OBSERVATION-GOVERNANCE-MARKER";

    @Test
    public void firstTurnHasNoDynamicPromptVariablesAndTaskAppearsOnce() {
        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder().completed(true).thought("直接回答").build());
        AgentContext context = context(TASK_MARKER);
        context.setMemoryPrompt(MEMORY_PROMPT_MARKER);

        agent(llm, new ReactorConfig()).run(context);

        ToolAskRequest request = captureSingleRequest(llm);
        List<LlmMessage> messages = request.getMessages();
        Assert.assertEquals(List.of(LlmMessageRole.SYSTEM, LlmMessageRole.USER),
                messages.stream().map(LlmMessage::getRole).toList());
        String system = messages.get(0).getContent();
        Assert.assertFalse(system.contains(TASK_MARKER));
        Assert.assertFalse("会话 memoryPrompt 不得隐式进入 ReAct SYSTEM", system.contains(MEMORY_PROMPT_MARKER));
        assertNoDynamicPlaceholders(system);
        // 首轮没有上一轮 thought/observation。
        Assert.assertFalse(system.contains("last_thought"));
        Assert.assertFalse(system.contains("last_observation"));
        Assert.assertEquals("任务只应作为一条 USER 消息出现一次",
                1, occurrences(join(messages), TASK_MARKER));
    }

    @Test
    public void laterTurnCarriesThoughtAndObservationOnceInNativeMessages() {
        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder()
                        .thought(THOUGHT_MARKER)
                        .toolCalls(List.of(call("call-1", "tool_a")))
                        .build(),
                ToolAskResponse.builder().completed(true).thought("已完成").build());
        AgentContext context = context(TASK_MARKER);

        agent(llm, new ReactorConfig()).run(context);

        ArgumentCaptor<ToolAskRequest> requests = ArgumentCaptor.forClass(ToolAskRequest.class);
        Mockito.verify(llm, Mockito.times(2)).toolAsk(requests.capture());
        List<LlmMessage> first = requests.getAllValues().get(0).getMessages();
        List<LlmMessage> second = requests.getAllValues().get(1).getMessages();

        Assert.assertEquals(List.of(LlmMessageRole.SYSTEM, LlmMessageRole.USER),
                first.stream().map(LlmMessage::getRole).toList());
        Assert.assertFalse(join(first).contains(THOUGHT_MARKER));
        Assert.assertFalse(join(first).contains(OBSERVATION_MARKER));

        Assert.assertEquals(List.of(LlmMessageRole.SYSTEM, LlmMessageRole.USER,
                        LlmMessageRole.ASSISTANT, LlmMessageRole.TOOL),
                second.stream().map(LlmMessage::getRole).toList());
        // SYSTEM 只构建一次并复用，不随轮次追加 thought/observation。
        Assert.assertEquals(first.get(0).getContent(), second.get(0).getContent());
        Assert.assertFalse(second.get(0).getContent().contains(THOUGHT_MARKER));
        Assert.assertFalse(second.get(0).getContent().contains(OBSERVATION_MARKER));
        assertNoDynamicPlaceholders(second.get(0).getContent());

        // 后续轮次的 thought/observation 各出现一次，由原生消息承载。
        Assert.assertEquals(THOUGHT_MARKER, second.get(2).getContent());
        Assert.assertEquals(OBSERVATION_MARKER, second.get(3).getContent());
        Assert.assertEquals("thought 不得在 SYSTEM 或其它消息重复",
                1, occurrences(join(second), THOUGHT_MARKER));
        Assert.assertEquals("observation 不得在 SYSTEM 或其它消息重复",
                1, occurrences(join(second), OBSERVATION_MARKER));
        Assert.assertEquals("call-1", second.get(3).getToolCallId());
    }

    @Test
    public void configuredMemoryPromptIsNotImplicitlyAppendedWhenTemplateHasNoPlaceholder() {
        ReactorConfig config = new ReactorConfig();
        config.setReactSystemPromptMap(
                "{\"default\":\"# 角色\\n静态系统提示\\n工具：{{tool_list}}\"}");
        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder().completed(true).thought("已完成").build());
        AgentContext context = context(TASK_MARKER);
        context.setMemoryPrompt(MEMORY_PROMPT_MARKER);

        agent(llm, config).run(context);

        List<LlmMessage> messages = captureSingleRequest(llm).getMessages();
        Assert.assertTrue(messages.get(0).getContent().contains("静态系统提示"));
        Assert.assertFalse("模板没有 {{memory_prompt}} 时不得运行时兜底拼接",
                join(messages).contains(MEMORY_PROMPT_MARKER));
        Assert.assertFalse(join(messages).contains("{{memory_prompt}}"));
    }

    @Test
    public void legacyDynamicTemplateFallsBackAndDoesNotDoubleInjectLastFields() {
        ReactorConfig config = new ReactorConfig();
        config.setReactSystemPromptMap(
                "{\"default\":\"任务：{{task}}\\n记忆：{{memory_prompt}}\\n上轮思考：{{last_thought}}\\n"
                        + "上轮观察：{{last_observation}}\\n工具：{{tool_list}}\"}");
        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder().completed(true).thought("已完成").build());
        AgentContext context = context(TASK_MARKER);
        context.setMemoryPrompt(MEMORY_PROMPT_MARKER);

        agent(llm, config).run(context);

        List<LlmMessage> messages = captureSingleRequest(llm).getMessages();
        String system = messages.get(0).getContent();
        Assert.assertTrue("旧动态模板应回退到稳定默认指令", system.contains("# 角色"));
        assertNoDynamicPlaceholders(system);
        Assert.assertFalse(system.contains(TASK_MARKER));
        Assert.assertFalse(system.contains(MEMORY_PROMPT_MARKER));
        Assert.assertEquals(1, occurrences(join(messages), TASK_MARKER));
    }

    private ToolAskRequest captureSingleRequest(LLM llm) {
        ArgumentCaptor<ToolAskRequest> request = ArgumentCaptor.forClass(ToolAskRequest.class);
        Mockito.verify(llm).toolAsk(request.capture());
        return request.getValue();
    }

    private void assertNoDynamicPlaceholders(String prompt) {
        for (String name : List.of("task", "query", "current_step", "max_step", "memory_prompt",
                "memory", "last_thought", "last_observation")) {
            Assert.assertFalse("SYSTEM 不得保留动态占位符 {{" + name + "}}",
                    prompt.contains("{{" + name + "}}"));
        }
    }

    private int occurrences(String text, String marker) {
        int count = 0;
        int index = 0;
        while ((index = text.indexOf(marker, index)) >= 0) {
            count++;
            index += marker.length();
        }
        return count;
    }

    private String join(List<LlmMessage> messages) {
        StringBuilder text = new StringBuilder();
        for (LlmMessage message : messages) {
            text.append(message.getContent() == null ? "" : message.getContent()).append('\n');
        }
        return text.toString();
    }

    private ReActAgent agent(LLM llm, ReactorConfig config) {
        ReflectionTestUtils.setField(config, "reactModelName", "test-model");
        RuntimeDependencies dependencies = Mockito.mock(RuntimeDependencies.class);
        Mockito.when(dependencies.reactorConfig()).thenReturn(config);
        ReActAgent agent = new ReActAgent();
        ReflectionTestUtils.setField(agent, "llm", llm);
        ReflectionTestUtils.setField(agent, "runtimeDependencies", dependencies);
        ReflectionTestUtils.setField(agent, "promptTemplateRenderer", new ReactPromptTemplateRenderer());
        ReflectionTestUtils.setField(agent, "toolRunner", new ObservationToolRunner());
        SessionContextCompactionService compaction = Mockito.mock(SessionContextCompactionService.class);
        Mockito.when(compaction.applyIfNeeded(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any(),
                        Mockito.any(), Mockito.any(), Mockito.any()))
                .thenAnswer(invocation -> invocation.getArgument(6));
        ReflectionTestUtils.setField(agent, "contextCompactionService", compaction);
        return agent;
    }

    private AgentContext context(String query) {
        AgentContext context = AgentContext.builder()
                .requestId("request-prompt-governance")
                .sessionId("session-prompt-governance")
                .query(query)
                .task(query)
                .maxStep(3)
                .build();
        context.setToolCollection(new ToolCollection(List.of(tool("tool_a"))));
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

    private static final class ObservationToolRunner implements ToolRunner {
        @Override
        public ToolExecutionResult run(ToolCollection collection, ToolInvokeRequest request, AgentContext context) {
            return ToolExecutionResult.builder()
                    .toolName(request.getToolName())
                    .toolCallId(request.getToolCallId())
                    .success(true)
                    .llmObservation(OBSERVATION_MARKER)
                    .build();
        }
    }
}
