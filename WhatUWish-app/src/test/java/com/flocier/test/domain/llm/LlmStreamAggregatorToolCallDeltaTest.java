package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.llm.LlmStreamAggregator;
import org.junit.Assert;
import org.junit.Test;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.metadata.ChatGenerationMetadata;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import reactor.core.publisher.Flux;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * T-20261212-155：聚合器向观察者暴露工具参数分片。
 *
 * <p>覆盖累计网关去重（只发新增后缀）、并行调用按 toolCallId 分流、无 id 分片归最近调用，
 * 以及最终聚合结果保持不变。</p>
 */
public class LlmStreamAggregatorToolCallDeltaTest {

    @Test
    public void shouldEmitOnlyNewSuffixForCumulativeToolArguments() {
        List<LlmStreamAggregator.Delta> deltas = new ArrayList<>();
        ChatResponse response = LlmStreamAggregator.aggregate(Flux.just(
                chunk(toolCall("call-1", "workspace_write", "{\"a\":1}")),
                chunk(toolCall("call-1", "", "{\"a\":1,\"b\":2}")),
                chunk(toolCall("call-1", "", "{\"a\":1,\"b\":2}"))
        ), 30, null, deltas::add);

        Assert.assertEquals(deltas.toString(), 2, deltas.size());
        Assert.assertEquals("{\"a\":1}", deltas.get(0).toolCalls().get(0).argumentsDelta());
        Assert.assertEquals(",\"b\":2}", deltas.get(1).toolCalls().get(0).argumentsDelta());
        Assert.assertEquals("call-1", deltas.get(0).toolCalls().get(0).toolCallId());
        Assert.assertEquals("workspace_write", deltas.get(0).toolCalls().get(0).toolName());

        AssistantMessage.ToolCall merged = response.getResult().getOutput().getToolCalls().get(0);
        Assert.assertEquals("{\"a\":1,\"b\":2}", merged.arguments());
        Assert.assertEquals("workspace_write", merged.name());
    }

    @Test
    public void shouldKeepParallelToolCallDeltasSeparate() {
        List<LlmStreamAggregator.Delta> deltas = new ArrayList<>();
        ChatResponse response = LlmStreamAggregator.aggregate(Flux.just(
                chunk(toolCall("call-a", "tool_a", "{\"q\":")),
                chunk(toolCall("", "", "1}")),
                chunk(toolCall("call-b", "tool_b", "{}"))
        ), 30, null, deltas::add);

        Assert.assertEquals(3, deltas.size());
        Assert.assertEquals("call-a", deltas.get(0).toolCalls().get(0).toolCallId());
        Assert.assertEquals("{\"q\":", deltas.get(0).toolCalls().get(0).argumentsDelta());
        Assert.assertEquals("call-a", deltas.get(1).toolCalls().get(0).toolCallId());
        Assert.assertEquals("1}", deltas.get(1).toolCalls().get(0).argumentsDelta());
        Assert.assertEquals("call-b", deltas.get(2).toolCalls().get(0).toolCallId());
        Assert.assertEquals("{}", deltas.get(2).toolCalls().get(0).argumentsDelta());

        List<AssistantMessage.ToolCall> calls = response.getResult().getOutput().getToolCalls();
        Assert.assertEquals(2, calls.size());
        Assert.assertEquals("{\"q\":1}", calls.get(0).arguments());
        Assert.assertEquals("{}", calls.get(1).arguments());
    }

    @Test
    public void shouldAttributeIdlessFragmentsToMostRecentCallAndExposeBlankIdOtherwise() {
        List<LlmStreamAggregator.Delta> deltas = new ArrayList<>();
        LlmStreamAggregator.aggregate(Flux.just(
                chunk(toolCall("call-1", "tool_a", "{}")),
                // 无 id、无 name：按聚合器规则归到最近一个调用，仍可带出 call-1。
                chunk(toolCall("", "", "x")),
                // 无 id、有新 name：新建匿名调用，id 为空，发布方必须丢弃。
                chunk(toolCall("", "tool_b", "{}"))
        ), 30, null, deltas::add);

        Assert.assertEquals(3, deltas.size());
        Assert.assertEquals("call-1", deltas.get(1).toolCalls().get(0).toolCallId());
        Assert.assertEquals("x", deltas.get(1).toolCalls().get(0).argumentsDelta());
        Assert.assertEquals("", deltas.get(2).toolCalls().get(0).toolCallId());
        Assert.assertEquals("tool_b", deltas.get(2).toolCalls().get(0).toolName());
    }

    @Test
    public void shouldKeepLegacyTwoArgumentDeltaCompatible() {
        LlmStreamAggregator.Delta delta = new LlmStreamAggregator.Delta("正文", "思考");
        Assert.assertEquals("正文", delta.content());
        Assert.assertEquals("思考", delta.reasoning());
        Assert.assertTrue(delta.toolCalls().isEmpty());
    }

    private ChatResponse chunk(AssistantMessage.ToolCall toolCall) {
        AssistantMessage message = AssistantMessage.builder()
                .content("")
                .properties(Map.of())
                .toolCalls(toolCall == null ? List.of() : List.of(toolCall))
                .build();
        ChatGenerationMetadata metadata = ChatGenerationMetadata.builder().finishReason("").build();
        return new ChatResponse(List.of(new Generation(message, metadata)));
    }

    private AssistantMessage.ToolCall toolCall(String id, String name, String arguments) {
        return new AssistantMessage.ToolCall(id, "function", name, arguments);
    }
}
