package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.agent.RunCancelledException;
import com.flocier.domain.agent.runtime.llm.LlmStreamAggregator;
import com.flocier.domain.agent.runtime.llm.LlmTimeoutException;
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
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/** T-20261205-07 P1-1：内部流式聚合的正文、reasoning、工具分片与空流判断。 */
public class LlmStreamAggregatorTest {

    @Test
    public void shouldMergeContentReasoningAndToolCallFragments() {
        ChatResponse response = LlmStreamAggregator.aggregate(Flux.just(
                chunk("先看", "需要", toolCall("call-1", "workspace_list", ""), null),
                chunk("文件", "确认", toolCall("", "", "{}"), null),
                chunk("", "", null, "TOOL_CALLS")
        ), 30, null);

        AssistantMessage output = response.getResult().getOutput();
        Assert.assertEquals("先看文件", output.getText());
        Assert.assertEquals("需要确认", output.getMetadata().get("reasoningContent"));
        Assert.assertEquals(1, output.getToolCalls().size());
        Assert.assertEquals("call-1", output.getToolCalls().get(0).id());
        Assert.assertEquals("workspace_list", output.getToolCalls().get(0).name());
        Assert.assertEquals("{}", output.getToolCalls().get(0).arguments());
        Assert.assertEquals("TOOL_CALLS", response.getResult().getMetadata().getFinishReason());
        Assert.assertTrue(LlmStreamAggregator.hasPayload(response));
    }

    @Test
    public void shouldKeepParallelToolCallsSeparate() {
        ChatResponse response = LlmStreamAggregator.aggregate(Flux.just(
                chunk("", "", toolCall("call-a", "tool_a", "{\"q\":"), null),
                chunk("", "", toolCall("", "", "1}"), null),
                chunk("", "", toolCall("call-b", "tool_b", "{}"), null)
        ), 30, null);

        List<AssistantMessage.ToolCall> calls = response.getResult().getOutput().getToolCalls();
        Assert.assertEquals(2, calls.size());
        Assert.assertEquals("call-a", calls.get(0).id());
        Assert.assertEquals("{\"q\":1}", calls.get(0).arguments());
        Assert.assertEquals("call-b", calls.get(1).id());
        Assert.assertEquals("{}", calls.get(1).arguments());
    }

    @Test
    public void shouldExposeDeltasWithoutChangingFinalResponse() {
        List<LlmStreamAggregator.Delta> deltas = new ArrayList<>();
        ChatResponse response = LlmStreamAggregator.aggregate(Flux.just(
                chunk("你", "想", null, null),
                chunk("好", "一下", null, null)
        ), 30, null, deltas::add);

        Assert.assertEquals("你好", response.getResult().getOutput().getText());
        Assert.assertEquals("想一下", response.getResult().getOutput().getMetadata().get("reasoningContent"));
        Assert.assertEquals(2, deltas.size());
        Assert.assertEquals("你", deltas.get(0).content());
        Assert.assertEquals("想", deltas.get(0).reasoning());
    }

    @Test
    public void shouldMarkEmptyChunkAsNoPayload() {
        ChatResponse empty = LlmStreamAggregator.aggregate(
                Flux.just(chunk("", "", null, "")), 30, null);
        Assert.assertFalse(LlmStreamAggregator.hasPayload(empty));
    }

    @Test
    public void shouldFailFastAndPreserveOriginalStreamError() {
        RuntimeException boom = new IllegalStateException("boom");
        long started = System.nanoTime();
        try {
            LlmStreamAggregator.aggregate(Flux.<ChatResponse>error(boom), 600, null);
            Assert.fail("流错误必须立即失败");
        } catch (RuntimeException failure) {
            Assert.assertSame("必须保留原始异常实例", boom, failure);
        }
        long elapsedMillis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
        Assert.assertTrue("错误不得挂到 timeout：elapsed=" + elapsedMillis, elapsedMillis < 2000);
    }

    @Test
    public void shouldAppendRepeatedCharsAsIncrement() {
        ChatResponse ascii = LlmStreamAggregator.aggregate(Flux.just(
                chunk("a", "", null, null), chunk("a", "", null, null)), 30, null);
        Assert.assertEquals("aa", ascii.getResult().getOutput().getText());

        ChatResponse chinese = LlmStreamAggregator.aggregate(Flux.just(
                chunk("谢", "", null, null), chunk("谢", "", null, null)), 30, null);
        Assert.assertEquals("谢谢", chinese.getResult().getOutput().getText());
    }

    /** 增量契约：更长前缀分片也按增量追加（a + ab -> aab），不做累计猜测。 */
    @Test
    public void shouldAppendLongerPrefixChunkAsIncrement() {
        ChatResponse response = LlmStreamAggregator.aggregate(Flux.just(
                chunk("a", "", null, null), chunk("ab", "", null, null)), 30, null);
        Assert.assertEquals("aab", response.getResult().getOutput().getText());
    }

    /** 相等分片一律按增量处理；不尝试识别“累计网关重复发同一全文”。 */
    @Test
    public void shouldAppendEqualFragmentInsteadOfAssumingCumulativeSnapshot() {
        ChatResponse response = LlmStreamAggregator.aggregate(Flux.just(
                chunk("ab", "", null, null), chunk("ab", "", null, null)), 30, null);
        Assert.assertEquals("abab", response.getResult().getOutput().getText());
    }

    @Test
    public void shouldPreserveWhitespaceOnlyDeltas() {
        ChatResponse space = LlmStreamAggregator.aggregate(Flux.just(
                chunk("hello", "", null, null),
                chunk(" ", "", null, null),
                chunk("world", "", null, null)), 30, null);
        Assert.assertEquals("hello world", space.getResult().getOutput().getText());

        ChatResponse newline = LlmStreamAggregator.aggregate(Flux.just(
                chunk("a", "", null, null),
                chunk("\n", "", null, null),
                chunk("b", "", null, null)), 30, null);
        Assert.assertEquals("a\nb", newline.getResult().getOutput().getText());

        ChatResponse spaces = LlmStreamAggregator.aggregate(Flux.just(
                chunk("a", "", null, null),
                chunk("  ", "", null, null),
                chunk("b", "", null, null)), 30, null);
        Assert.assertEquals("a  b", spaces.getResult().getOutput().getText());

        ChatResponse tab = LlmStreamAggregator.aggregate(Flux.just(
                chunk("a", "", null, null),
                chunk("\t", "", null, null),
                chunk("b", "", null, null)), 30, null);
        Assert.assertEquals("a\tb", tab.getResult().getOutput().getText());
    }

    @Test
    public void shouldPreserveWhitespaceOnlyReasoningFragments() {
        List<LlmStreamAggregator.Delta> deltas = new ArrayList<>();
        ChatResponse space = LlmStreamAggregator.aggregate(Flux.just(
                chunk("", "想", null, null),
                chunk("", " ", null, null),
                chunk("", "一下", null, null)), 30, null, deltas::add);
        Assert.assertEquals("想 一下", space.getResult().getOutput().getMetadata().get("reasoningContent"));
        Assert.assertEquals(3, deltas.size());
        Assert.assertEquals(" ", deltas.get(1).reasoning());
        Assert.assertNull(deltas.get(1).content());

        ChatResponse newline = LlmStreamAggregator.aggregate(Flux.just(
                chunk("", "a", null, null),
                chunk("", "\n", null, null),
                chunk("", "b", null, null)), 30, null);
        Assert.assertEquals("a\nb", newline.getResult().getOutput().getMetadata().get("reasoningContent"));
    }

    @Test
    public void shouldNotTreatWhitespaceOnlyReasoningAsPayload() {
        ChatResponse blankReasoning = LlmStreamAggregator.aggregate(
                Flux.just(chunk("", " ", null, "STOP")), 30, null);
        Assert.assertEquals(" ", blankReasoning.getResult().getOutput().getMetadata().get("reasoningContent"));
        Assert.assertFalse("纯空白 reasoning 仍应回退", LlmStreamAggregator.hasPayload(blankReasoning));
    }

    @Test
    public void shouldForwardWhitespaceOnlyDeltaToObserver() {
        List<LlmStreamAggregator.Delta> deltas = new ArrayList<>();
        LlmStreamAggregator.aggregate(Flux.just(
                chunk("hello", "", null, null),
                chunk(" ", "", null, null),
                chunk("world", "", null, null)), 30, null, deltas::add);

        Assert.assertEquals(3, deltas.size());
        Assert.assertEquals(" ", deltas.get(1).content());
        Assert.assertNull(deltas.get(1).reasoning());
    }

    @Test
    public void shouldNotTreatFinishReasonAloneAsPayload() {
        ChatResponse finishOnly = LlmStreamAggregator.aggregate(
                Flux.just(chunk("", "", null, "STOP")), 30, null);
        Assert.assertEquals("STOP", finishOnly.getResult().getMetadata().getFinishReason());
        Assert.assertFalse("仅有 finishReason 不算载荷", LlmStreamAggregator.hasPayload(finishOnly));
    }

    @Test
    public void shouldKeepAggregationWhenDeltaObserverThrows() {
        ChatResponse response = LlmStreamAggregator.aggregate(Flux.just(
                chunk("完整", "思考", null, null), chunk("回答", "", null, null)),
                30, null, delta -> {
                    throw new IllegalStateException("observer down");
                });
        Assert.assertEquals("完整回答", response.getResult().getOutput().getText());
        Assert.assertEquals("思考", response.getResult().getOutput().getMetadata().get("reasoningContent"));
    }

    @Test
    public void shouldDisposeSubscriptionAndThrowCancelledWhenTokenCancels() throws Exception {
        AtomicBoolean cancelled = new AtomicBoolean(false);
        AtomicBoolean disposed = new AtomicBoolean(false);
        AtomicReference<Runnable> listener = new AtomicReference<>();
        RunCancellationToken token = new RunCancellationToken() {
            @Override
            public boolean isCancelled() {
                return cancelled.get();
            }

            @Override
            public void onCancel(Runnable callback) {
                listener.set(callback);
            }
        };
        Flux<ChatResponse> stream = Flux.<ChatResponse>never().doOnCancel(() -> disposed.set(true));
        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            Future<?> future = pool.submit(() -> LlmStreamAggregator.aggregate(stream, 30, token));
            long deadline = System.currentTimeMillis() + 2000;
            while (listener.get() == null && System.currentTimeMillis() < deadline) {
                Thread.sleep(10);
            }
            Assert.assertNotNull("取消回调应已注册", listener.get());
            Thread.sleep(100);
            cancelled.set(true);
            listener.get().run();
            try {
                future.get(3, TimeUnit.SECONDS);
                Assert.fail("取消后应抛出 RunCancelledException");
            } catch (ExecutionException failure) {
                Assert.assertTrue(failure.getCause() instanceof RunCancelledException);
            }
        } finally {
            pool.shutdownNow();
        }
        Assert.assertTrue("取消必须 dispose 流订阅", disposed.get());
    }

    /** 取消与流错误同时发生时，取消优先，不把 dispose 引起的错误当原始失败。 */
    @Test
    public void shouldPreferCancellationOverStreamError() {
        AtomicBoolean cancelled = new AtomicBoolean(false);
        RunCancellationToken token = new RunCancellationToken() {
            @Override
            public boolean isCancelled() {
                return cancelled.get();
            }

            @Override
            public void onCancel(Runnable callback) {
                // 模拟取消在订阅后、错误到达前生效。
                cancelled.set(true);
            }
        };
        try {
            LlmStreamAggregator.aggregate(
                    Flux.<ChatResponse>error(new IllegalStateException("boom")), 30, token);
            Assert.fail("取消应优先抛出 RunCancelledException");
        } catch (RunCancelledException expected) {
            // expected
        }
    }

    @Test
    public void shouldDisposeSubscriptionOnTimeout() {
        AtomicBoolean disposed = new AtomicBoolean(false);
        Flux<ChatResponse> stream = Flux.<ChatResponse>never().doOnCancel(() -> disposed.set(true));
        try {
            LlmStreamAggregator.aggregate(stream, 1, null);
            Assert.fail("超时应抛出 LlmTimeoutException");
        } catch (LlmTimeoutException expected) {
            // expected
        }
        Assert.assertTrue("超时必须 dispose 流订阅", disposed.get());
    }

    private ChatResponse chunk(String content, String reasoning, AssistantMessage.ToolCall toolCall,
                               String finishReason) {
        Map<String, Object> properties = reasoning == null ? Map.of()
                : Map.of("reasoningContent", reasoning);
        AssistantMessage message = AssistantMessage.builder()
                .content(content)
                .properties(properties)
                .toolCalls(toolCall == null ? List.of() : List.of(toolCall))
                .build();
        ChatGenerationMetadata metadata = ChatGenerationMetadata.builder()
                .finishReason(finishReason == null ? "" : finishReason)
                .build();
        return new ChatResponse(List.of(new Generation(message, metadata)));
    }

    private AssistantMessage.ToolCall toolCall(String id, String name, String arguments) {
        return new AssistantMessage.ToolCall(id, "function", name, arguments);
    }
}
