package com.flocier.infrastructure.adapter.port;

import com.flocier.domain.agent.runtime.llm.LlmChatModelFactory;
import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.LlmTimeouts;
import org.apache.commons.lang3.StringUtils;
import org.springframework.ai.model.ApiKey;
import org.springframework.ai.model.ModelOptionsUtils;
import org.springframework.ai.model.SimpleApiKey;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.ai.openai.api.OpenAiApi;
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
                    .map(data -> ModelOptionsUtils.jsonToObject(data, ChatCompletionChunk.class));
        }
    }
}
