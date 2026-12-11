package com.flocier.infrastructure.adapter.port;

import com.flocier.domain.agent.runtime.llm.LlmChatModelFactory;
import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.LlmTimeouts;
import org.apache.commons.lang3.StringUtils;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.ai.openai.api.OpenAiApi;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import java.net.http.HttpClient;
import java.time.Duration;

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

        OpenAiApi openAiApi = OpenAiApi.builder()
                .baseUrl(config.getBaseUrl().trim())
                .apiKey(StringUtils.defaultString(config.getApiKey()))
                .completionsPath(StringUtils.defaultIfBlank(config.getInterfacePath(), "/v1/chat/completions"))
                .restClientBuilder(restClientBuilder)
                .build();

        return OpenAiChatModel.builder()
                .openAiApi(openAiApi)
                .defaultOptions(OpenAiChatOptions.builder()
                        .model(config.getModel())
                        .build())
                .build();
    }
}
