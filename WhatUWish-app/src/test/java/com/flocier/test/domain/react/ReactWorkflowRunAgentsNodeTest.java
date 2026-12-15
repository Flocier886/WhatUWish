package com.flocier.test.domain.react;

import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.execute.react.step.ReactWorkflowFinishNode;
import com.flocier.domain.agent.execute.react.step.ReactWorkflowRunAgentsNode;
import com.flocier.domain.agent.execute.react.step.factory.DefaultReactWorkflowStrategyFactory;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.react.ReactFinalAnswerResolver;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeDescriptor;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeRegistry;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeSource;
import com.flocier.domain.agent.runtime.artifact.selection.ArtifactSelectionParser;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;

/** T-20261205-07：主线只跑一次 ReAct，终答取最后一条无 tool_calls 的 assistant 文本。 */
public class ReactWorkflowRunAgentsNodeTest {

    @Test
    public void shouldUseLastAssistantTextWithoutSecondModelCall() throws Exception {
        Fixture fixture = fixture("raw react result", context -> {
            context.getMemory().add(user("整理文件"));
            context.getMemory().add(assistant("先列目录。", toolCall("call-1")));
            context.getMemory().add(assistant("已整理完成，共 1 个文件。", null));
        });

        fixture.node.apply(command(), fixture.dynamicContext());

        Assert.assertEquals("已整理完成，共 1 个文件。", fixture.context.getResult());
        Mockito.verify(fixture.agent, Mockito.times(1)).run(fixture.context);
        Mockito.verify(fixture.finish, Mockito.times(1))
                .apply(Mockito.any(), Mockito.any());
    }

    @Test
    public void shouldFallBackToReActResultWhenNoFinalAssistantText() throws Exception {
        Fixture fixture = fixture("max_step_reached", context ->
                context.getMemory().add(assistant("准备调用工具。", toolCall("call-2"))));

        fixture.node.apply(command(), fixture.dynamicContext());

        Assert.assertEquals("max_step_reached", fixture.context.getResult());
        Mockito.verify(fixture.agent, Mockito.times(1)).run(fixture.context);
    }

    /** T-20261205-07 P2-1：$$$ 选择段只进 selection，不进入 RUN_COMPLETED.summary。 */
    @Test
    public void shouldStripArtifactDelimiterFromFinalResult() throws Exception {
        Fixture fixture = fixture("raw", context -> context.getMemory().add(
                assistant("已完成汇总。\n$$$ call-1::artifact-1", null)));
        ArtifactRuntimeSource source = ArtifactRuntimeSource.builder()
                .runId("run-1").sessionId("session-1").requestId("request-1").traceId("trace-1")
                .toolCallId("call-1").toolName("workspace_write").build();
        ArtifactRuntimeDescriptor descriptor = ArtifactRuntimeDescriptor.builder()
                .artifactId("artifact-1").name("report.md").fileName("report.md")
                .artifactType("file").artifactRole("output").visibility("visible")
                .sourceType("workspace_write").sourceName("workspace_write")
                .storageType("local_artifact_storage").storageKey("session/run/report.md")
                .fileSize(12L).build();
        fixture.context.getArtifactRuntimeRegistry().register(source, descriptor);

        fixture.node.apply(command(), fixture.dynamicContext());

        Assert.assertEquals("已完成汇总。", fixture.context.getResult());
        Assert.assertFalse(fixture.context.getResult().contains("$$$"));
    }

    /** 退化场景：回复只有选择段时，终答也不能回退到带 $$$ 的原文。 */
    @Test
    public void shouldNotLeakDelimiterWhenAnswerOnlyContainsSelection() throws Exception {
        Fixture fixture = fixture("raw", context -> context.getMemory().add(
                assistant("$$$ call-1::artifact-1", null)));

        fixture.node.apply(command(), fixture.dynamicContext());

        Assert.assertEquals("", fixture.context.getResult());
        Assert.assertFalse(fixture.context.getResult().contains("$$$"));
    }

    /** KI-AGENT-001：终答含 DSML 原始工具调用块时只保留正常正文。 */
    @Test
    public void shouldStripRawToolMarkerAndKeepNormalText() throws Exception {
        Fixture fixture = fixture("raw", context -> context.getMemory().add(assistant(
                "已整理 2 个文件。\n<｜｜DSML｜｜ calls>\n"
                        + "<｜｜DSML｜｜ invoke name=\"workspace_list\">"
                        + "<｜｜DSML｜｜ parameter name=\"path\">inputs</｜｜DSML｜｜ parameter>"
                        + "</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>", null)));

        fixture.node.apply(command(), fixture.dynamicContext());

        Assert.assertEquals("已整理 2 个文件。", fixture.context.getResult());
        Assert.assertFalse(fixture.context.getResult().contains("DSML"));
    }

    /** KI-AGENT-001：正常完成但终答只有协议标记时给出受控摘要，不泄露标记也不伪造结论。 */
    @Test
    public void shouldFallbackToControlledSummaryWhenAnswerOnlyContainsRawMarker() throws Exception {
        String rawMarkerOnly = "<｜｜DSML｜｜ calls> <｜｜DSML｜｜ invoke name=\"file_read\">";
        Fixture fixture = fixture(rawMarkerOnly, context -> context.getMemory().add(assistant(
                rawMarkerOnly, null)));

        fixture.node.apply(command(), fixture.dynamicContext());

        Assert.assertFalse(fixture.context.getResult().contains("DSML"));
        Assert.assertTrue(fixture.context.getResult().contains("未返回可读的结论"));
        Assert.assertTrue(fixture.context.getResult().contains("保留"));
    }

    /** KI-AGENT-001 反例：普通 HTML/代码尖括号与中文正文不受影响。 */
    @Test
    public void shouldPreserveNormalHtmlAndCodeAngles() throws Exception {
        String normal = "说明：<div>内容</div>\n```java\nMap<String, List<Integer>> map;\n```\n中文正文保持。";
        Fixture fixture = fixture("raw", context -> context.getMemory().add(assistant(normal, null)));

        fixture.node.apply(command(), fixture.dynamicContext());

        Assert.assertEquals(normal, fixture.context.getResult());
    }

    private Fixture fixture(String reactResult, java.util.function.Consumer<AgentContext> memoryWriter) throws Exception {
        ReactWorkflowRunAgentsNode node = new ReactWorkflowRunAgentsNode();
        ReActAgent agent = Mockito.mock(ReActAgent.class);
        ReactWorkflowFinishNode finish = Mockito.mock(ReactWorkflowFinishNode.class);
        ReflectionTestUtils.setField(node, "reActAgent", agent);
        ReflectionTestUtils.setField(node, "reactFinalAnswerResolver", new ReactFinalAnswerResolver());
        ReflectionTestUtils.setField(node, "artifactSelectionParser", new ArtifactSelectionParser());
        ReflectionTestUtils.setField(node, "reactWorkflowFinishNode", finish);
        AgentContext context = AgentContext.builder()
                .artifactRuntimeRegistry(new ArtifactRuntimeRegistry()).build();
        Mockito.when(agent.run(context)).thenAnswer(invocation -> {
            memoryWriter.accept(context);
            return reactResult;
        });
        return new Fixture(node, agent, finish, context);
    }

    private record Fixture(ReactWorkflowRunAgentsNode node, ReActAgent agent, ReactWorkflowFinishNode finish,
                           AgentContext context) {
        DefaultReactWorkflowStrategyFactory.DynamicContext dynamicContext() {
            return DefaultReactWorkflowStrategyFactory.DynamicContext.builder().agentContext(context).build();
        }
    }

    private ExecuteCommandEntity command() {
        return ExecuteCommandEntity.builder().sessionId("session-1").message("整理文件").maxStep(3).build();
    }

    private LlmMessage user(String content) {
        return LlmMessage.builder().role(LlmMessageRole.USER).content(content).build();
    }

    private LlmMessage assistant(String content, ToolCall toolCall) {
        return LlmMessage.builder().role(LlmMessageRole.ASSISTANT).content(content)
                .toolCalls(toolCall == null ? List.of() : List.of(toolCall)).build();
    }

    private ToolCall toolCall(String id) {
        return ToolCall.builder().id(id).type("function")
                .function(ToolCall.Function.builder().name("workspace_list").arguments("{}").build())
                .build();
    }
}
