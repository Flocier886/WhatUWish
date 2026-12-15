package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ReactFinalAnswerResolver;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import org.junit.Assert;
import org.junit.Test;

import java.util.List;

/** T-20261205-07：终答只取 ReAct 最后一条无 tool_calls 的 assistant 文本。 */
public class ReactFinalAnswerResolverTest {

    private final ReactFinalAnswerResolver resolver = new ReactFinalAnswerResolver();

    @Test
    public void shouldReturnLastAssistantWithoutToolCalls() {
        AgentContext context = AgentContext.builder().build();
        context.setReactMemorySnapshot(List.of(
                user("整理文件"),
                assistant("我先列出文件。", toolCall("call-1")),
                LlmMessage.builder().role(LlmMessageRole.TOOL).toolCallId("call-1").content("a.txt").build(),
                assistant("已整理完成，共 1 个文件。", null)));

        Assert.assertEquals("已整理完成，共 1 个文件。", resolver.resolve(context));
    }

    @Test
    public void shouldReturnNullWhenLastAssistantStillHasToolCalls() {
        AgentContext context = AgentContext.builder().build();
        context.setReactMemorySnapshot(List.of(
                user("继续"),
                assistant("准备调用工具。", toolCall("call-2")),
                LlmMessage.builder().role(LlmMessageRole.TOOL).toolCallId("call-2").content("pending").build(),
                assistant("", toolCall("call-3"))));

        Assert.assertNull(resolver.resolve(context));
    }

    @Test
    public void shouldReturnNullForBlankFinalContent() {
        AgentContext context = AgentContext.builder().build();
        context.setReactMemorySnapshot(List.of(
                assistant("有过程", toolCall("call-1")),
                assistant("   ", null)));

        Assert.assertNull(resolver.resolve(context));
    }

    @Test
    public void shouldPreferFrozenSnapshotOverLiveMemory() {
        AgentContext context = AgentContext.builder().build();
        context.setReactMemorySnapshot(List.of(assistant("冻结终答", null)));
        context.getMemory().add(assistant("后来的摘要不应被采用", null));

        Assert.assertEquals("冻结终答", resolver.resolve(context));
    }

    @Test
    public void shouldSanitizeRawToolMarkerFromFinalAnswer() {
        AgentContext context = AgentContext.builder().build();
        context.setReactMemorySnapshot(List.of(
                assistant("先调用工具。", toolCall("call-1")),
                assistant("正常结论。\n<｜｜DSML｜｜ calls>\n"
                        + "<｜｜DSML｜｜ invoke name=\"workspace_list\"></｜｜DSML｜｜ invoke>\n"
                        + "</｜｜DSML｜｜ calls>", null)));

        String resolved = resolver.resolve(context);

        Assert.assertEquals("正常结论。", resolved);
        Assert.assertFalse(resolved.contains("DSML"));
    }

    @Test
    public void shouldReturnNullWhenFinalAnswerOnlyContainsRawMarker() {
        AgentContext context = AgentContext.builder().build();
        context.setReactMemorySnapshot(List.of(
                assistant("<｜｜DSML｜｜ calls> <｜｜DSML｜｜ invoke name=\"file_read\">", null)));

        Assert.assertNull(resolver.resolve(context));
    }

    private static LlmMessage user(String content) {
        return LlmMessage.builder().role(LlmMessageRole.USER).content(content).build();
    }

    private static LlmMessage assistant(String content, ToolCall toolCall) {
        return LlmMessage.builder().role(LlmMessageRole.ASSISTANT).content(content)
                .toolCalls(toolCall == null ? List.of() : List.of(toolCall)).build();
    }

    private static ToolCall toolCall(String id) {
        return ToolCall.builder().id(id).type("function")
                .function(ToolCall.Function.builder().name("workspace_list").arguments("{}").build())
                .build();
    }
}
