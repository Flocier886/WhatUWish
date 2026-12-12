package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.llm.LlmBehaviorConfig;
import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmProviderConfig;
import com.flocier.domain.agent.runtime.llm.LlmSettings;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.LlmSettingsRegistry;
import org.junit.Test;

import java.util.LinkedHashMap;
import java.util.Map;

import static org.junit.Assert.assertEquals;

public class LlmSettingsRegistryTest {

    @Test
    public void shouldResolveDefaultModelAndMergeProviderFields() {
        Map<String, LlmProviderConfig> providers = new LinkedHashMap<>();
        providers.put("default-openai", LlmProviderConfig.builder()
                .baseUrl("https://provider.example.com")
                .apiKey("provider-key")
                .interfacePath("/v1/chat/completions")
                .extParams(Map.of("top_p", 0.9))
                .build());

        Map<String, LlmModelConfig> models = new LinkedHashMap<>();
        models.put("default-chat", LlmModelConfig.builder()
                .provider("default-openai")
                .model("gpt-4o-mini")
                .temperature(0.6)
                .maxTokens(1024)
                .contextWindowTokens(128_000)
                .timeoutSeconds(90)
                .connectTimeoutSeconds(5)
                .readTimeoutSeconds(80)
                .parallelToolCalls(Boolean.TRUE)
                .extParams(Map.of("seed", 7))
                .build());

        LlmSettingsRegistry registry = new LlmSettingsRegistry(LlmSettings.builder()
                .defaultModel("default-chat")
                .models(models)
                .providers(providers)
                .behavior(new LlmBehaviorConfig())
                .build());

        LlmResolvedModel resolvedModel = registry.resolve(null);

        assertEquals("default-chat", resolvedModel.getAlias());
        assertEquals("gpt-4o-mini", resolvedModel.getConfig().getModel());
        assertEquals("https://provider.example.com", resolvedModel.getConfig().getBaseUrl());
        assertEquals("provider-key", resolvedModel.getConfig().getApiKey());
        assertEquals("/v1/chat/completions", resolvedModel.getConfig().getInterfacePath());
        assertEquals(Double.valueOf(0.9), resolvedModel.getConfig().getExtParams().get("top_p"));
        assertEquals(Integer.valueOf(7), resolvedModel.getConfig().getExtParams().get("seed"));
        // S2a：contextWindowTokens 必须在 mergeWithProvider 后保留，供 CONTEXT_USAGE 分母使用。
        assertEquals(Integer.valueOf(128_000), resolvedModel.getConfig().getContextWindowTokens());
        assertEquals(Integer.valueOf(90), resolvedModel.getConfig().getTimeoutSeconds());
        assertEquals(Integer.valueOf(5), resolvedModel.getConfig().getConnectTimeoutSeconds());
        assertEquals(Integer.valueOf(80), resolvedModel.getConfig().getReadTimeoutSeconds());
        assertEquals(Boolean.TRUE, resolvedModel.getConfig().getParallelToolCalls());
    }

    @Test(expected = IllegalStateException.class)
    public void shouldThrowWhenModelAliasDoesNotExist() {
        LlmSettingsRegistry registry = new LlmSettingsRegistry(LlmSettings.builder()
                .defaultModel("missing-model")
                .models(new LinkedHashMap<>())
                .providers(new LinkedHashMap<>())
                .behavior(new LlmBehaviorConfig())
                .build());

        registry.resolve(null);
    }
}
