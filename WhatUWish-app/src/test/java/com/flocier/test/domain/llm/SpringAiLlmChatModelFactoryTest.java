package com.flocier.test.domain.llm;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.exc.InvalidFormatException;
import com.flocier.domain.agent.runtime.llm.LlmCallException;
import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.LlmTimeouts;
import com.flocier.domain.agent.runtime.llm.LlmUserFacingError;
import com.flocier.domain.agent.runtime.llm.retry.LlmErrorCode;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureClassifier;
import com.flocier.infrastructure.adapter.port.SpringAiLlmChatModelFactory;
import org.junit.Test;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.ai.openai.api.OpenAiApi;
import org.springframework.ai.openai.api.OpenAiApi.ChatCompletionChunk;
import org.springframework.ai.openai.api.OpenAiApi.ChatCompletionFinishReason;
import org.springframework.http.client.ClientHttpRequestFactory;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.client.RestClient;
import reactor.core.publisher.Flux;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

/**
 * T-20261211-121：Spring AI 模型工厂把超时参数原样落到 HTTP 客户端。
 */
public class SpringAiLlmChatModelFactoryTest {

    private final SpringAiLlmChatModelFactory factory = new SpringAiLlmChatModelFactory();

    @Test
    public void shouldBuildChatModelWithResolvedConfig() {
        OpenAiChatModel chatModel = factory.create(resolvedModel(), new LlmTimeouts(120, 10, 30, 30));

        assertNotNull(chatModel);
        assertEquals("gpt-4o-mini", chatModel.getDefaultOptions().getModel());
    }

    @Test
    public void shouldApplyConnectAndRequestTimeoutsToHttpClient() {
        OpenAiChatModel chatModel = factory.create(resolvedModel(), new LlmTimeouts(120, 3, 7, 7));

        OpenAiApi openAiApi = (OpenAiApi) ReflectionTestUtils.getField(chatModel, "openAiApi");
        RestClient restClient = (RestClient) ReflectionTestUtils.getField(openAiApi, "restClient");
        ClientHttpRequestFactory requestFactory =
                (ClientHttpRequestFactory) ReflectionTestUtils.getField(restClient, "clientRequestFactory");
        JdkClientHttpRequestFactory jdkRequestFactory = (JdkClientHttpRequestFactory) requestFactory;

        Duration readTimeout = (Duration) ReflectionTestUtils.getField(jdkRequestFactory, "readTimeout");
        HttpClient httpClient = (HttpClient) ReflectionTestUtils.getField(jdkRequestFactory, "httpClient");

        assertEquals(Duration.ofSeconds(7), readTimeout);
        assertEquals(Duration.ofSeconds(3), httpClient.connectTimeout().orElseThrow());
    }

    /**
     * T-20261214-190 P2-2 真实形态：provider 返回 {@code finish_reason:"error"}。
     * 该 chunk 必须能解析（不抛 InvalidFormatException），载荷保留，再以稳定失败语义结束。
     */
    @Test
    public void shouldTolerateProviderErrorFinishReasonAndEndWithStableFailure() {
        String json = "{\"id\":\"chunk-error-1\",\"model\":\"group/auto-deepseek-v4-1-flash\","
                + "\"object\":\"chat.completion.chunk\",\"created\":0,"
                + "\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\"},"
                + "\"logprobs\":null,\"finish_reason\":\"error\"}],"
                + "\"usage\":{\"prompt_tokens\":0,\"completion_tokens\":533,\"total_tokens\":533,"
                + "\"completion_tokens_details\":null,"
                + "\"prompt_tokens_details\":{\"accepted_prediction_tokens\":0,\"audio_tokens\":0,"
                + "\"reasoning_tokens\":0,\"rejected_prediction_tokens\":0,\"cached_tokens\":0}}}";

        List<ChatCompletionChunk> emitted = new ArrayList<>();
        AtomicReference<Throwable> failure = new AtomicReference<>();
        parse(json)
                .doOnNext(emitted::add)
                .onErrorResume(error -> {
                    failure.set(error);
                    return Flux.empty();
                })
                .blockLast();

        assertEquals("错误 chunk 本身仍必须被解析并发出", 1, emitted.size());
        ChatCompletionChunk chunk = emitted.get(0);
        assertEquals("usage 不得因 finish_reason 兼容而丢失",
                533, chunk.usage().totalTokens().intValue());
        assertNull("未知 finish_reason 置空，不伪造成 STOP", chunk.choices().get(0).finishReason());

        Throwable error = failure.get();
        assertNotNull("finish_reason=error 必须以失败结束本轮", error);
        assertTrue("不得再把 Jackson InvalidFormatException 泄漏给上层",
                error instanceof LlmCallException);
        LlmCallException callFailure = (LlmCallException) error;
        assertEquals(LlmErrorCode.LLM_SERVER_ERROR.code(), callFailure.getErrorCode());
        assertEquals(LlmUserFacingError.messageFor(LlmErrorCode.LLM_SERVER_ERROR),
                callFailure.getUserMessage());
        assertEquals("既有分类器必须保留稳定错误码，不被二次归类为 UNKNOWN",
                LlmErrorCode.LLM_SERVER_ERROR,
                LlmFailureClassifier.classify(error).code());
        assertEquals("被 SDK/Reactor 包裹时仍按因果链保留 LLM_SERVER_ERROR",
                LlmErrorCode.LLM_SERVER_ERROR,
                LlmFailureClassifier.classify(new RuntimeException("wrapped", error)).code());
    }

    /** provider 在 error chunk 里仍携带正文/tool_calls 时，解析阶段不得丢弃。 */
    @Test
    public void shouldKeepPayloadOnErrorFinishReasonChunk() {
        String json = "{\"id\":\"chunk-error-2\",\"model\":\"group/auto-deepseek-v4-1-flash\","
                + "\"object\":\"chat.completion.chunk\",\"created\":0,"
                + "\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"partial\","
                + "\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"type\":\"function\","
                + "\"function\":{\"name\":\"skill_view\",\"arguments\":\"{\\\"name\\\":\\\"x\\\"}\"}}]},"
                + "\"logprobs\":null,\"finish_reason\":\"error\"}],"
                + "\"usage\":{\"prompt_tokens\":12,\"completion_tokens\":34,\"total_tokens\":46}}";

        List<ChatCompletionChunk> emitted = new ArrayList<>();
        parse(json).doOnNext(emitted::add).onErrorResume(error -> Flux.empty()).blockLast();

        assertEquals(1, emitted.size());
        ChatCompletionChunk chunk = emitted.get(0);
        assertEquals("partial", chunk.choices().get(0).delta().content());
        assertEquals(1, chunk.choices().get(0).delta().toolCalls().size());
        assertEquals("skill_view", chunk.choices().get(0).delta().toolCalls().get(0).function().name());
        assertEquals(46, chunk.usage().totalTokens().intValue());
    }

    /** 既有 STOP / TOOL_CALLS 行为保持不变。 */
    @Test
    public void shouldKeepKnownFinishReasonsUnchanged() {
        ChatCompletionChunk stop = parse("{\"id\":\"stop-1\",\"choices\":[{\"index\":0,"
                + "\"delta\":{\"role\":\"assistant\",\"content\":\"done\"},\"finish_reason\":\"stop\"}]}")
                .blockFirst();
        assertNotNull(stop);
        assertEquals(ChatCompletionFinishReason.STOP, stop.choices().get(0).finishReason());
        assertEquals("done", stop.choices().get(0).delta().content());

        ChatCompletionChunk toolCalls = parse("{\"id\":\"tool-1\",\"choices\":[{\"index\":0,"
                + "\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_9\",\"type\":\"function\","
                + "\"function\":{\"name\":\"web_search\",\"arguments\":\"{}\"}}]},"
                + "\"finish_reason\":\"tool_calls\"}]}").blockFirst();
        assertNotNull(toolCalls);
        assertEquals(ChatCompletionFinishReason.TOOL_CALLS, toolCalls.choices().get(0).finishReason());
        assertEquals("web_search",
                toolCalls.choices().get(0).delta().toolCalls().get(0).function().name());
    }

    /** 其他 provider 扩展值同样有界兼容，但不被误判为模型服务失败。 */
    @Test
    public void shouldTolerateUnknownFinishReasonWithoutFailure() {
        ChatCompletionChunk chunk = parse("{\"id\":\"ext-1\",\"choices\":[{\"index\":0,"
                + "\"delta\":{\"role\":\"assistant\"},\"finish_reason\":\"provider_magic\"}]}")
                .blockFirst();

        assertNotNull(chunk);
        assertNull(chunk.choices().get(0).finishReason());

        // Jackson 默认拒绝大写枚举名；大小写变体也按扩展值兼容，而不是中断流。
        ChatCompletionChunk upperCase = parse("{\"id\":\"ext-2\",\"choices\":[{\"index\":0,"
                + "\"delta\":{\"role\":\"assistant\"},\"finish_reason\":\"STOP\"}]}")
                .blockFirst();
        assertNotNull(upperCase);
        assertNull(upperCase.choices().get(0).finishReason());
    }

    /** 非 finish_reason 的 JSON 损坏仍抛原始异常，保持可诊断。 */
    @Test
    public void shouldStillThrowOnMalformedJson() {
        RuntimeException error = assertThrows(RuntimeException.class,
                () -> parse("{\"id\":\"broken\",\"choices\":["));

        assertFalse("不能把任意 JSON 损坏伪装成不需要的诊断",
                hasCause(error, InvalidFormatException.class));
        assertTrue("原始 JSON 解析异常必须保留在因果链中",
                hasCause(error, JsonProcessingException.class));
    }

    @SuppressWarnings("unchecked")
    private Flux<ChatCompletionChunk> parse(String json) {
        return (Flux<ChatCompletionChunk>) ReflectionTestUtils.invokeMethod(
                factory, "parseStreamChunk", json);
    }

    private static boolean hasCause(Throwable error, Class<? extends Throwable> type) {
        Throwable current = error;
        int guard = 0;
        while (current != null && guard++ < 16) {
            if (type.isInstance(current)) {
                return true;
            }
            current = current.getCause() == current ? null : current.getCause();
        }
        return false;
    }

    private LlmResolvedModel resolvedModel() {
        LlmModelConfig config = LlmModelConfig.builder()
                .provider("local")
                .model("gpt-4o-mini")
                .baseUrl("https://api.example.com")
                .apiKey("test-key")
                .interfacePath("/v1/chat/completions")
                .build();
        return LlmResolvedModel.builder()
                .alias("default-chat")
                .config(config)
                .build();
    }
}
