package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.llm.LlmStreamAggregator;
import org.junit.Assert;
import org.junit.Test;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.metadata.ChatGenerationMetadata;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.chat.model.MessageAggregator;
import reactor.core.publisher.Flux;

import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

/**
 * T-20261211-130：Spring AI 1.1.0 tool 窗口流式合并回归夹具。
 *
 * <p>T-41 回放实验只覆盖了“上游有正文且结束 chunk 带空 content”的顺序样本，并把
 * “tool 窗口内 {@code content:""} 或交错时 merge 覆盖正文”记录为潜在风险。本夹具用
 * 离线构造的 {@link ChatResponse}/{@link Generation}/{@link AssistantMessage} 序列锁定三类形态：</p>
 *
 * <ol>
 *   <li>正文 → 带 tool_calls 且 {@code content=""} 的分片 → 正文/结束；</li>
 *   <li>正文分片与同一 tool_call 的参数分片交错；</li>
 *   <li>并行多个 tool_call，中间穿插 {@code content=""} 的分片。</li>
 * </ol>
 *
 * <p>生产路径并非只经过本项目聚合器：Spring AI 1.1.0
 * {@code OpenAiChatModel.internalStream(...)} 最终 publisher（字节码
 * {@code lambda$internalStream$13:271-292}）会无条件用
 * {@code new MessageAggregator().aggregate(...)} 包装后续流，即使
 * {@code internalToolExecutionEnabled=false} 也是如此。因此本类同时 characterization
 * Spring AI {@link MessageAggregator} 转发 chunk 的正文拼接与最终聚合 response 的正文，
 * 确认“Spring AI 合并层是否丢正文”。全部离线，不启动服务、不连网络或真实模型。</p>
 */
public class LlmStreamToolWindowMergeFixtureTest {

    private static final String EARLY_TEXT = "我会先说明。";
    private static final String LATE_TEXT = "然后继续。";
    private static final String EXPECTED_TEXT = EARLY_TEXT + LATE_TEXT;

    @Test
    public void appAggregatorKeepsTextAcrossToolCallChunkWithEmptyContent() {
        ChatResponse response = LlmStreamAggregator.aggregate(Flux.just(
                chunk(EARLY_TEXT, null, null),
                chunk("", toolCall("call-1", "tool_a", ""), "TOOL_CALLS"),
                chunk("", toolCall("", "", "{\"q\":1}"), null),
                chunk("", null, null),
                chunk(LATE_TEXT, null, null),
                chunk("", null, null)
        ), 30, null);

        AssistantMessage output = response.getResult().getOutput();
        Assert.assertEquals("tool 窗口内空 content 分片不得覆盖已有正文", EXPECTED_TEXT, output.getText());
        Assert.assertEquals(1, output.getToolCalls().size());
        Assert.assertEquals("call-1", output.getToolCalls().get(0).id());
        Assert.assertEquals("tool_a", output.getToolCalls().get(0).name());
        Assert.assertEquals("{\"q\":1}", output.getToolCalls().get(0).arguments());
        Assert.assertEquals("TOOL_CALLS", response.getResult().getMetadata().getFinishReason());
    }

    @Test
    public void appAggregatorKeepsTextWhenContentAndToolArgumentFragmentsInterleave() {
        ChatResponse response = LlmStreamAggregator.aggregate(Flux.just(
                chunk("开始", null, null),
                chunk("", toolCall("call-1", "tool_a", ""), null),
                chunk("中间", null, null),
                chunk("", toolCall("", "", "{\"q\":"), null),
                chunk("结束", null, null),
                chunk("", toolCall("", "", "1}"), null),
                chunk("", null, "TOOL_CALLS")
        ), 30, null);

        AssistantMessage output = response.getResult().getOutput();
        Assert.assertEquals("正文与工具参数交错时不得丢正文", "开始中间结束", output.getText());
        Assert.assertEquals(1, output.getToolCalls().size());
        Assert.assertEquals("{\"q\":1}", output.getToolCalls().get(0).arguments());
    }

    @Test
    public void appAggregatorKeepsTextAcrossParallelToolCallsWithEmptyContentChunks() {
        ChatResponse response = LlmStreamAggregator.aggregate(Flux.just(
                chunk("并行", null, null),
                chunk("", toolCall("call-a", "tool_a", ""), null),
                chunk("", toolCall("", "", "{\"q\":1}"), null),
                chunk("", null, null),
                chunk("", toolCall("call-b", "tool_b", ""), null),
                chunk("", toolCall("", "", "{}"), null),
                chunk("", null, null),
                chunk("调用", null, null),
                chunk("", null, "TOOL_CALLS")
        ), 30, null);

        AssistantMessage output = response.getResult().getOutput();
        Assert.assertEquals("并行工具调用之间的空 content 不得覆盖正文", "并行调用", output.getText());
        Assert.assertEquals(2, output.getToolCalls().size());
        Assert.assertEquals("call-a", output.getToolCalls().get(0).id());
        Assert.assertEquals("tool_a", output.getToolCalls().get(0).name());
        Assert.assertEquals("{\"q\":1}", output.getToolCalls().get(0).arguments());
        Assert.assertEquals("call-b", output.getToolCalls().get(1).id());
        Assert.assertEquals("tool_b", output.getToolCalls().get(1).name());
        Assert.assertEquals("{}", output.getToolCalls().get(1).arguments());
    }

    /**
     * 直接 characterization Spring AI 1.1.0 的合并实现本身：与生产路径相同的 chunk 序列。
     * 同时断言“转发 chunk 的正文拼接”和“最终聚合 response 的正文”，覆盖空 content tool 分片窗口。
     */
    @Test
    public void springAiMessageAggregatorKeepsTextAcrossToolWindowEmptyContent() {
        SpringAiAggregation result = aggregateWithSpringAi(
                chunk(EARLY_TEXT, null, null),
                chunk("", toolCall("call-1", "tool_a", ""), "TOOL_CALLS"),
                chunk("", toolCall("", "", "{\"q\":1}"), null),
                chunk("", null, null),
                chunk(LATE_TEXT, null, null),
                chunk("", null, "STOP"));

        Assert.assertEquals("Spring AI 转发 chunk 的正文拼接不得丢",
                EXPECTED_TEXT, result.streamedText());
        Assert.assertEquals("Spring AI 聚合 response 的正文不得丢",
                EXPECTED_TEXT, result.aggregated().getResult().getOutput().getText());
    }

    /**
     * 生产 MessageAggregator 路径：正文与同一 tool_call 的参数分片交错。
     * 这是任务卡要求、而 T-41 顺序样本未覆盖的形态。
     */
    @Test
    public void springAiMessageAggregatorKeepsTextWhenContentAndToolArgumentsInterleave() {
        SpringAiAggregation result = aggregateWithSpringAi(
                chunk("开始", null, null),
                chunk("", toolCall("call-1", "tool_a", ""), null),
                chunk("", toolCall("", "", "{\"q\":"), null),
                chunk("中间", null, null),
                chunk("", toolCall("", "", "1}"), null),
                chunk("结束", null, null),
                chunk("", null, "TOOL_CALLS"));

        Assert.assertEquals("正文与工具参数交错时，转发 chunk 的正文拼接不得丢",
                "开始中间结束", result.streamedText());
        Assert.assertEquals("正文与工具参数交错时，聚合 response 的正文不得丢",
                "开始中间结束", result.aggregated().getResult().getOutput().getText());
    }

    /**
     * 生产 MessageAggregator 路径：两个并行 tool_call 的参数分片之间穿插 {@code content=""}，
     * 正文分片位于工具窗口前后与中间。
     */
    @Test
    public void springAiMessageAggregatorKeepsTextAcrossParallelToolCallsWithEmptyContent() {
        SpringAiAggregation result = aggregateWithSpringAi(
                chunk("并行", null, null),
                chunk("", toolCall("call-a", "tool_a", ""), null),
                chunk("", toolCall("", "", "{\"q\":1}"), null),
                chunk("", null, null),
                chunk("", toolCall("call-b", "tool_b", ""), null),
                chunk("中间", null, null),
                chunk("", toolCall("", "", "{}"), null),
                chunk("", null, null),
                chunk("调用", null, null),
                chunk("", null, "TOOL_CALLS"));

        Assert.assertEquals("并行工具调用穿插空 content 时，转发 chunk 的正文拼接不得丢",
                "并行中间调用", result.streamedText());
        Assert.assertEquals("并行工具调用穿插空 content 时，聚合 response 的正文不得丢",
                "并行中间调用", result.aggregated().getResult().getOutput().getText());
    }

    /**
     * characterization：Spring AI 1.1.0 MessageAggregator 对 toolCall 分片只做 addAll，不按 id 归并。
     * 本项目生产流虽经过 MessageAggregator，但工具调用归并仍由下游 LlmStreamAggregator 完成。
     */
    @Test
    public void springAiMessageAggregatorDoesNotMergeToolCallFragmentsById() {
        SpringAiAggregation result = aggregateWithSpringAi(
                chunk("", toolCall("call-1", "tool_a", ""), null),
                chunk("", toolCall("", "", "{\"q\":1}"), "TOOL_CALLS"));

        List<AssistantMessage.ToolCall> calls = result.aggregated().getResult().getOutput().getToolCalls();
        Assert.assertEquals("1.1.0 MessageAggregator 原样 addAll 工具分片", 2, calls.size());
        Assert.assertEquals("call-1", calls.get(0).id());
        Assert.assertEquals("", calls.get(0).arguments());
        Assert.assertEquals("", calls.get(1).id());
        Assert.assertEquals("{\"q\":1}", calls.get(1).arguments());
    }

    /**
     * 负向对照：用测试内的 “last-writer-wins” 参考实现证明本夹具的正文断言确实能捕获覆盖型回归。
     * 该实现只代表被怀疑的合并失败模式，不参与生产路径。
     */
    @Test
    public void overwriteMergeReferenceLosesTextProvingFixtureSensitivity() {
        List<ChatResponse> chunks = List.of(
                chunk(EARLY_TEXT, null, null),
                chunk("", null, null),
                chunk(LATE_TEXT, null, null),
                chunk("", null, null));

        Assert.assertEquals("覆盖型合并会丢正文，故上面的正文断言可真实失败",
                "", overwriteMerge(chunks));
        Assert.assertNotEquals(EXPECTED_TEXT, overwriteMerge(chunks));
    }

    /**
     * 运行 Spring AI {@link MessageAggregator}：返回的 Flux 是原始 chunk 流（聚合结果只经 consumer 回传），
     * 因此同时记录转发 chunk 的正文拼接与最终聚合 response 的正文。
     */
    private static SpringAiAggregation aggregateWithSpringAi(ChatResponse... chunks) {
        AtomicReference<ChatResponse> aggregated = new AtomicReference<>();
        List<ChatResponse> forwarded = new MessageAggregator()
                .aggregate(Flux.just(chunks), aggregated::set)
                .collectList()
                .block();
        Assert.assertNotNull("MessageAggregator 转发流不应为空", forwarded);
        Assert.assertEquals("MessageAggregator 应原样转发每个 chunk", chunks.length, forwarded.size());
        Assert.assertNotNull("聚合结果必须回传", aggregated.get());

        StringBuilder streamedText = new StringBuilder();
        for (ChatResponse chunk : forwarded) {
            Assert.assertNotNull(chunk.getResult());
            String text = chunk.getResult().getOutput().getText();
            if (text != null) {
                streamedText.append(text);
            }
        }
        return new SpringAiAggregation(streamedText.toString(), aggregated.get());
    }

    private record SpringAiAggregation(String streamedText, ChatResponse aggregated) {
    }

    private static String overwriteMerge(List<ChatResponse> chunks) {
        String merged = "";
        for (ChatResponse chunk : chunks) {
            if (chunk == null || chunk.getResult() == null || chunk.getResult().getOutput() == null) {
                continue;
            }
            String content = chunk.getResult().getOutput().getText();
            if (content != null) {
                merged = content;
            }
        }
        return merged;
    }

    private static ChatResponse chunk(String content, AssistantMessage.ToolCall toolCall, String finishReason) {
        AssistantMessage message = AssistantMessage.builder()
                .content(content)
                .properties(Map.of())
                .toolCalls(toolCall == null ? List.of() : List.of(toolCall))
                .build();
        ChatGenerationMetadata metadata = ChatGenerationMetadata.builder()
                .finishReason(finishReason == null ? "" : finishReason)
                .build();
        return new ChatResponse(List.of(new Generation(message, metadata)));
    }

    private static AssistantMessage.ToolCall toolCall(String id, String name, String arguments) {
        return new AssistantMessage.ToolCall(id, "function", name, arguments);
    }
}
