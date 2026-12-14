package com.flocier.infrastructure.adapter.port;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.exc.InvalidFormatException;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.flocier.domain.agent.runtime.llm.LlmCallException;
import com.flocier.domain.agent.runtime.llm.LlmChatModelFactory;
import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.LlmTimeouts;
import com.flocier.domain.agent.runtime.llm.LlmUserFacingError;
import com.flocier.domain.agent.runtime.llm.retry.LlmErrorCode;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureClassification;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureReason;
import org.apache.commons.lang3.StringUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.ai.model.ApiKey;
import org.springframework.ai.model.ModelOptionsUtils;
import org.springframework.ai.model.SimpleApiKey;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.ai.openai.api.OpenAiApi;
import org.springframework.ai.openai.api.OpenAiApi.ChatCompletionChunk;
import org.springframework.ai.retry.RetryUtils;
import org.springframework.http.HttpHeaders;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.util.Assert;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.ResponseErrorHandler;
import org.springframework.web.client.RestClient;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Flux;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Set;
import java.util.function.Predicate;

/**
 * {@link LlmChatModelFactory} 的 Spring AI 实现。
 *
 * <p>集中构造 JDK {@link HttpClient}、{@link JdkClientHttpRequestFactory}、
 * {@link RestClient} 与 {@link OpenAiApi}，使 domain 不依赖
 * {@code org.springframework.web.client}。</p>
 */
@Component
public class SpringAiLlmChatModelFactory implements LlmChatModelFactory {

    private static final Logger log = LoggerFactory.getLogger(SpringAiLlmChatModelFactory.class);

    /** Spring AI 枚举声明的小写 finish_reason；UNKNOWN 只用于内部映射，不是合法线上值。 */
    private static final Set<String> KNOWN_FINISH_REASONS =
            Set.of("stop", "length", "content_filter", "tool_calls", "tool_call");

    @Override
    public OpenAiChatModel create(LlmResolvedModel resolvedModel, LlmTimeouts timeouts) {
        LlmModelConfig config = resolvedModel.getConfig();

        HttpClient httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(timeouts.connectSeconds()))
                .build();
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(httpClient);
        // JDK 客户端在响应头/响应体读取阶段都应用该超时，因此它同时约束本次调用的总时长。
        requestFactory.setReadTimeout(Duration.ofSeconds(timeouts.requestSeconds()));
        RestClient.Builder restClientBuilder = RestClient.builder().requestFactory(requestFactory);

        // T-20261213-160：Spring AI 1.1.0 的 OpenAiApi.chatCompletionStream 会把整个工具调用
        // 窗口 reduce 成单个 chunk，导致真实 SSE 只暴露一帧完整参数。这里改用不做窗口聚合的
        // 实现，逐 SSE 事件交给 OpenAiChatModel；权威聚合仍由 LlmStreamAggregator 完成。
        OpenAiApi openAiApi = new RawStreamingOpenAiApi(
                config.getBaseUrl().trim(),
                new SimpleApiKey(StringUtils.defaultString(config.getApiKey())),
                new LinkedMultiValueMap<>(),
                StringUtils.defaultIfBlank(config.getInterfacePath(), "/v1/chat/completions"),
                "/v1/embeddings",
                restClientBuilder,
                WebClient.builder(),
                RetryUtils.DEFAULT_RESPONSE_ERROR_HANDLER);

        return OpenAiChatModel.builder()
                .openAiApi(openAiApi)
                .defaultOptions(OpenAiChatOptions.builder()
                        .model(config.getModel())
                        .build())
                .build();
    }

    /**
     * 解析单条 SSE data。
     *
     * <p>Spring AI 的 {@code ChatCompletionFinishReason} 是封闭枚举，provider 返回扩展值
     * （例如 {@code "error"}）时直接反序列化会抛 {@link InvalidFormatException}，整条流中断。
     * 这里只对该枚举做有界兼容：未知 finish_reason 置为 null 以保留正文/tool_calls/usage；
     * {@code "error"} 在 chunk 发出后以稳定错误码 {@code LLM_SERVER_ERROR} 结束本轮。
     * 其他 JSON 损坏仍抛原始异常，保持可诊断。</p>
     */
    static Flux<ChatCompletionChunk> parseStreamChunk(String data) {
        try {
            return Flux.just(ModelOptionsUtils.jsonToObject(data, ChatCompletionChunk.class));
        } catch (RuntimeException failure) {
            if (!isFinishReasonEnumFailure(failure)) {
                throw failure;
            }
            return parseWithLenientFinishReason(data, failure);
        }
    }

    private static Flux<ChatCompletionChunk> parseWithLenientFinishReason(String data, RuntimeException failure) {
        try {
            JsonNode root = ModelOptionsUtils.OBJECT_MAPPER.readTree(data);
            boolean providerError = false;
            String extendedReason = null;
            JsonNode choices = root.get("choices");
            if (choices != null && choices.isArray()) {
                for (JsonNode choice : choices) {
                    if (!(choice instanceof ObjectNode objectChoice)) {
                        continue;
                    }
                    JsonNode finishReason = objectChoice.get("finish_reason");
                    if (finishReason == null || !finishReason.isTextual()) {
                        continue;
                    }
                    String value = finishReason.asText();
                    if (isKnownFinishReason(value)) {
                        continue;
                    }
                    if (extendedReason == null) {
                        extendedReason = value;
                    }
                    providerError = providerError || "error".equalsIgnoreCase(value.trim());
                    // 置空而不是猜测成 STOP：既让 Jackson 接受，也不伪造成功完成。
                    objectChoice.putNull("finish_reason");
                }
            }
            ChatCompletionChunk chunk = ModelOptionsUtils.OBJECT_MAPPER
                    .treeToValue(root, ChatCompletionChunk.class);
            if (!providerError) {
                log.warn("LLM stream chunk has provider-extended finish_reason={}, tolerated",
                        safeFinishReason(extendedReason));
                return Flux.just(chunk);
            }
            log.warn("LLM stream ended by provider finish_reason=error, mapped to {}", LlmErrorCode.LLM_SERVER_ERROR);
            // 先发出该 chunk（正文/tool_calls/usage 仍进入聚合与 live delta），
            // 再以既有失败语义结束，避免丢失该帧载荷或伪装成成功完成。
            return Flux.just(chunk).concatWith(Flux.error(providerStreamFailure()));
        } catch (Exception lenientFailure) {
            failure.addSuppressed(lenientFailure);
            throw failure;
        }
    }

    /** 只接受 Spring AI 枚举声明的小写 JSON 值；大小写变体按 provider 扩展值兼容。 */
    private static boolean isKnownFinishReason(String value) {
        return value != null && KNOWN_FINISH_REASONS.contains(value.trim());
    }

    /** 只兼容 finish_reason 枚举的 InvalidFormatException，其他 JSON 损坏不吞。 */
    private static boolean isFinishReasonEnumFailure(Throwable failure) {
        Throwable current = failure;
        int guard = 0;
        while (current != null && guard++ < 16) {
            if (current instanceof InvalidFormatException invalidFormat
                    && invalidFormat.getTargetType() == OpenAiApi.ChatCompletionFinishReason.class) {
                return true;
            }
            current = current.getCause() == current ? null : current.getCause();
        }
        return false;
    }

    private static LlmCallException providerStreamFailure() {
        LlmFailureClassification classification = LlmFailureClassification.of(
                LlmErrorCode.LLM_SERVER_ERROR,
                "Provider ended the streaming response with finish_reason=error.",
                LlmFailureReason.SERVER_ERROR,
                false);
        return new LlmCallException(classification, LlmUserFacingError.messageFor(classification), null);
    }

    /** 只记录有限长度的枚举样式值，避免把任意上游文本写入日志。 */
    private static String safeFinishReason(String value) {
        return value != null && value.length() <= 32 && value.matches("[A-Za-z0-9_-]+")
                ? value : "<unrecognized>";
    }

    /**
     * 逐 SSE 事件输出的 {@link OpenAiApi}。
     *
     * <p>只覆盖流式方法；非流式调用、请求体构造、响应元数据转换仍复用 Spring AI 原实现。
     * 与 1.1.0 原实现的差异仅在于去掉
     * {@code windowUntil(...).concatMapIterable(chunk -> reduce(merge))} 的工具调用窗口折叠，
     * 因此 {@code OpenAiChatModel.stream()} 对每个参数增量各产出一个 chunk，而最终参数仍由
     * 本项目 {@code LlmStreamAggregator} 拼接，字节结果不变。</p>
     */
    private static final class RawStreamingOpenAiApi extends OpenAiApi {

        private static final Predicate<String> SSE_DONE_PREDICATE = "[DONE]"::equals;

        private final WebClient streamingClient;
        private final String completionsPath;
        private final ApiKey apiKey;
        private final MultiValueMap<String, String> defaultHeaders;

        private RawStreamingOpenAiApi(String baseUrl, ApiKey apiKey, MultiValueMap<String, String> headers,
                                      String completionsPath, String embeddingsPath,
                                      RestClient.Builder restClientBuilder, WebClient.Builder webClientBuilder,
                                      ResponseErrorHandler responseErrorHandler) {
            super(baseUrl, apiKey, headers, completionsPath, embeddingsPath,
                    restClientBuilder, webClientBuilder, responseErrorHandler);
            this.completionsPath = completionsPath;
            this.apiKey = apiKey;
            this.defaultHeaders = headers;
            this.streamingClient = webClientBuilder.clone()
                    .baseUrl(baseUrl)
                    .defaultHeaders(h -> h.addAll(headers))
                    .build();
        }

        @Override
        public Flux<ChatCompletionChunk> chatCompletionStream(ChatCompletionRequest request) {
            return chatCompletionStream(request, new LinkedMultiValueMap<>());
        }

        @Override
        public Flux<ChatCompletionChunk> chatCompletionStream(ChatCompletionRequest request,
                                                              MultiValueMap<String, String> additionalHeaders) {
            Assert.notNull(request, "The request body can not be null.");
            Assert.isTrue(Boolean.TRUE.equals(request.stream()),
                    "Request must set the stream property to true.");
            Assert.notNull(additionalHeaders, "Additional headers must not be null.");
            return this.streamingClient.post()
                    .uri(this.completionsPath)
                    .headers(httpHeaders -> {
                        httpHeaders.addAll(this.defaultHeaders);
                        httpHeaders.addAll(additionalHeaders);
                        if (!httpHeaders.containsKey(HttpHeaders.AUTHORIZATION)
                                && !(this.apiKey instanceof org.springframework.ai.model.NoopApiKey)) {
                            httpHeaders.setBearerAuth(this.apiKey.getValue());
                        }
                    })
                    .bodyValue(request)
                    .retrieve()
                    .bodyToFlux(String.class)
                    .takeUntil(SSE_DONE_PREDICATE)
                    .filter(SSE_DONE_PREDICATE.negate())
                    .concatMap(SpringAiLlmChatModelFactory::parseStreamChunk);
        }
    }
}
