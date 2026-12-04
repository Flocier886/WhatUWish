package com.flocier.domain.agent.runtime.llm;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.ai.openai.api.OpenAiApi;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 基于 YAML 模型配置解析可复用的 OpenAI-compatible ChatModel。
 */
@Slf4j
@Component
public class YamlLlmModelResolver implements LlmModelResolver {

    private final Map<String, OpenAiChatModel> modelCache = new ConcurrentHashMap<>();

    @Value("${reactor.llm.timeout-seconds:600}")
    private int defaultTimeoutSeconds = 600;
    @Value("${reactor.llm.connect-timeout-seconds:10}")
    private int defaultConnectTimeoutSeconds = 10;
    @Value("${reactor.llm.read-timeout-seconds:0}")
    private int defaultReadTimeoutSeconds = 0;

    @Override
    public OpenAiChatModel resolve(LlmResolvedModel resolvedModel) {
        if (resolvedModel == null || resolvedModel.getConfig() == null) {
            throw new IllegalArgumentException("Resolved model must not be null");
        }
        LlmModelConfig config = resolvedModel.getConfig();
        String cacheKey = buildCacheKey(resolvedModel.getAlias(), config);
        return modelCache.computeIfAbsent(cacheKey, key -> createModel(resolvedModel));
    }

    private OpenAiChatModel createModel(LlmResolvedModel resolvedModel) {
        LlmModelConfig config = resolvedModel.getConfig();
        if (StringUtils.isBlank(config.getBaseUrl())) {
            throw new IllegalStateException("LLM baseUrl is empty for model alias: " + resolvedModel.getAlias());
        }
        if (StringUtils.isBlank(config.getModel())) {
            throw new IllegalStateException("LLM model name is empty for model alias: " + resolvedModel.getAlias());
        }

        int overallSeconds = positiveOrDefault(config.getTimeoutSeconds(), defaultTimeoutSeconds);
        int connectSeconds = positiveOrDefault(config.getConnectTimeoutSeconds(), defaultConnectTimeoutSeconds);
        int readSeconds = positiveOrDefault(config.getReadTimeoutSeconds(),
                defaultReadTimeoutSeconds > 0 ? defaultReadTimeoutSeconds : overallSeconds);
        int requestSeconds = Math.max(1, Math.min(overallSeconds, readSeconds));

        HttpClient httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(Math.max(1, connectSeconds)))
                .build();
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(httpClient);
        // JDK 客户端在响应头/响应体读取阶段都应用该超时，因此它同时约束本次调用的总时长。
        requestFactory.setReadTimeout(Duration.ofSeconds(requestSeconds));
        RestClient.Builder restClientBuilder = RestClient.builder().requestFactory(requestFactory);

        OpenAiApi openAiApi = OpenAiApi.builder()
                .baseUrl(config.getBaseUrl().trim())
                .apiKey(StringUtils.defaultString(config.getApiKey()))
                .completionsPath(StringUtils.defaultIfBlank(config.getInterfacePath(), "/v1/chat/completions"))
                .restClientBuilder(restClientBuilder)
                .build();

        OpenAiChatModel chatModel = OpenAiChatModel.builder()
                .openAiApi(openAiApi)
                .defaultOptions(OpenAiChatOptions.builder()
                        .model(config.getModel())
                        .build())
                .build();

        log.info("初始化新 LLM ChatModel, alias={}, model={}", resolvedModel.getAlias(), config.getModel());
        return chatModel;
    }

    private int positiveOrDefault(Integer value, int fallback) {
        return value != null && value > 0 ? value : fallback;
    }

    private String buildCacheKey(String alias, LlmModelConfig config) {
        return String.join("::",
                StringUtils.defaultString(alias),
                StringUtils.defaultString(config.getProvider()),
                StringUtils.defaultString(config.getModel()),
                StringUtils.defaultString(config.getBaseUrl()),
                StringUtils.defaultString(config.getInterfacePath()),
                StringUtils.defaultString(config.getApiKey()),
                String.valueOf(config.getTimeoutSeconds()),
                String.valueOf(config.getConnectTimeoutSeconds()),
                String.valueOf(config.getReadTimeoutSeconds()),
                String.valueOf(config.getParallelToolCalls()),
                JSON.toJSONString(config.getExtParams()));
    }
}
