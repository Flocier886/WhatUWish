package com.flocier.domain.agent.runtime.llm;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 基于 YAML 模型配置解析可复用的 OpenAI-compatible ChatModel。
 *
 * <p>本类只负责配置校验、缓存与超时语义；HTTP 客户端与 Spring AI 模型对象的
 * 构造委托给 {@link LlmChatModelFactory}。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class YamlLlmModelResolver implements LlmModelResolver {

    private final LlmChatModelFactory chatModelFactory;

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

        LlmTimeouts timeouts = LlmTimeouts.resolve(config, defaultTimeoutSeconds,
                defaultConnectTimeoutSeconds, defaultReadTimeoutSeconds);
        OpenAiChatModel chatModel = chatModelFactory.create(resolvedModel, timeouts);

        log.info("初始化新 LLM ChatModel, alias={}, model={}", resolvedModel.getAlias(), config.getModel());
        return chatModel;
    }

    /**
     * D250：缓存 key 只保留 apiKey 的 SHA-256 指纹，不在内存 key 中出现明文密钥；
     * 同一 apiKey 命中同一实例、不同 apiKey 仍隔离，缓存命中语义不变。
     */
    private String buildCacheKey(String alias, LlmModelConfig config) {
        return String.join("::",
                StringUtils.defaultString(alias),
                StringUtils.defaultString(config.getProvider()),
                StringUtils.defaultString(config.getModel()),
                StringUtils.defaultString(config.getBaseUrl()),
                StringUtils.defaultString(config.getInterfacePath()),
                secretFingerprint(config.getApiKey()),
                String.valueOf(config.getTimeoutSeconds()),
                String.valueOf(config.getConnectTimeoutSeconds()),
                String.valueOf(config.getReadTimeoutSeconds()),
                String.valueOf(config.getParallelToolCalls()),
                JSON.toJSONString(config.getExtParams()));
    }

    /** 空密钥保持空指纹；非空密钥用单向 SHA-256 十六进制摘要参与 key。 */
    private static String secretFingerprint(String apiKey) {
        if (StringUtils.isEmpty(apiKey)) {
            return "";
        }
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(apiKey.getBytes(StandardCharsets.UTF_8));
            return "sha256:" + HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException("SHA-256 unavailable", unavailable);
        }
    }
}
