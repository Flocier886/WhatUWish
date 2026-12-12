package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.LlmResponseMapper;
import com.flocier.domain.agent.runtime.llm.LlmUsage;
import org.junit.Test;
import org.springframework.ai.chat.metadata.ChatResponseMetadata;
import org.springframework.ai.chat.metadata.DefaultUsage;
import org.springframework.ai.chat.metadata.Usage;
import org.springframework.ai.openai.api.OpenAiApi;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

/**
 * usage 明细必须从 provider 原生响应完整回填；缺失字段保持 null，不填 0。
 */
public class LlmObservabilityUsageMappingTest {

    @Test
    public void mapsOpenAiNativeUsageDetails() {
        OpenAiApi.Usage nativeUsage = new OpenAiApi.Usage(
                20, 10, 30,
                new OpenAiApi.Usage.PromptTokensDetails(3, 4),
                new OpenAiApi.Usage.CompletionTokenDetails(7, 0, 2, 0));
        Usage usage = new DefaultUsage(10, 20, 30, nativeUsage);

        LlmUsage mapped = new LlmResponseMapper().mapUsage(usage, model(128_000));

        assertEquals(Integer.valueOf(10), mapped.getPromptTokens());
        assertEquals(Integer.valueOf(20), mapped.getCompletionTokens());
        assertEquals(Integer.valueOf(30), mapped.getTotalTokens());
        assertEquals(Integer.valueOf(4), mapped.getCachedPromptTokens());
        assertEquals(Integer.valueOf(3), mapped.getPromptAudioTokens());
        assertEquals(Integer.valueOf(7), mapped.getReasoningTokens());
        assertEquals(Integer.valueOf(2), mapped.getCompletionAudioTokens());
        assertEquals(Integer.valueOf(128_000), mapped.getContextWindowTokens());
        // Spring AI 的 OpenAI record 不暴露 text/image 明细：必须是 null 而不是 0。
        assertNull(mapped.getPromptTextTokens());
        assertNull(mapped.getPromptImageTokens());
        assertNull(mapped.getCompletionTextTokens());
    }

    @Test
    public void missingProviderDetailsStayNull() {
        Usage usage = new DefaultUsage(10, 20, 30, null);

        LlmUsage mapped = new LlmResponseMapper().mapUsage(usage, model(100_000));

        assertNull(mapped.getCachedPromptTokens());
        assertNull(mapped.getReasoningTokens());
        assertNull(mapped.getPromptAudioTokens());
        assertNull(mapped.getCompletionAudioTokens());
        // 未显式配置窗口时不得写默认 100k；分母必须为 null。
        assertNull(new LlmResponseMapper().mapUsage(usage).getContextWindowTokens());
    }

    @Test
    public void readsSystemFingerprintFromSpringAiMetadata() {
        ChatResponseMetadata metadata = ChatResponseMetadata.builder()
                .id("chatcmpl-1")
                .model("gpt-4o-mini")
                .keyValue("system-fingerprint", "fp_abc")
                .build();

        LlmResponseMapper mapper = new LlmResponseMapper();
        assertEquals("fp_abc", mapper.systemFingerprint(metadata));
        assertNull(mapper.systemFingerprint(ChatResponseMetadata.builder().model("gpt-4o-mini").build()));
    }

    private LlmResolvedModel model(int contextWindowTokens) {
        return LlmResolvedModel.builder()
                .alias("primary")
                .config(LlmModelConfig.builder()
                        .provider("openai")
                        .model("gpt-4o-mini")
                        .contextWindowTokens(contextWindowTokens)
                        .build())
                .build();
    }
}
