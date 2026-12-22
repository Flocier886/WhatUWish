package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.llm.LlmChatModelFactory;
import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.YamlLlmModelResolver;
import org.junit.Test;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * D250：LLM 模型缓存 key 不再包含明文 apiKey，只使用 SHA-256 指纹；
 * 同一密钥仍命中同一实例，不同密钥仍隔离。
 */
public class YamlLlmModelResolverCacheKeyTest {

    @Test
    public void cacheKeyUsesSecretFingerprintAndKeepsHitSemantics() {
        LlmChatModelFactory factory = mock(LlmChatModelFactory.class);
        OpenAiChatModel first = mock(OpenAiChatModel.class);
        OpenAiChatModel second = mock(OpenAiChatModel.class);
        OpenAiChatModel third = mock(OpenAiChatModel.class);
        when(factory.create(any(), any())).thenReturn(first, second, third);
        YamlLlmModelResolver resolver = new YamlLlmModelResolver(factory);

        OpenAiChatModel same1 = resolver.resolve(resolved("sk-plain-secret-1"));
        OpenAiChatModel same2 = resolver.resolve(resolved("sk-plain-secret-1"));
        OpenAiChatModel changed = resolver.resolve(resolved("sk-plain-secret-2"));

        assertSame("同一配置与密钥应命中缓存", same1, same2);
        assertNotSame("不同密钥必须隔离", same1, changed);
        verify(factory, times(2)).create(any(), any());

        @SuppressWarnings("unchecked")
        Map<String, OpenAiChatModel> cache =
                (Map<String, OpenAiChatModel>) ReflectionTestUtils.getField(resolver, "modelCache");
        assertEquals(2, cache.size());
        for (String key : cache.keySet()) {
            assertFalse("缓存 key 不得出现明文 apiKey", key.contains("sk-plain-secret"));
            assertTrue("缓存 key 使用带算法标识的 SHA-256 指纹", key.contains("sha256:"));
        }
        assertEquals(first, cache.get(cache.keySet().stream()
                .filter(key -> key.contains(
                        "sha256:" + sha256("sk-plain-secret-1")))
                .findFirst()
                .orElseThrow()));
    }

    private static LlmResolvedModel resolved(String apiKey) {
        LlmModelConfig config = LlmModelConfig.builder()
                .provider("local")
                .model("gpt-4o-mini")
                .baseUrl("https://api.example.com")
                .apiKey(apiKey)
                .interfacePath("/v1/chat/completions")
                .build();
        return LlmResolvedModel.builder().alias("default-chat").config(config).build();
    }

    private static String sha256(String value) {
        try {
            byte[] digest = java.security.MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(digest);
        } catch (java.security.NoSuchAlgorithmException unavailable) {
            throw new IllegalStateException(unavailable);
        }
    }
}
