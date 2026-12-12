package com.flocier.domain.agent.runtime.llm;

import com.alibaba.fastjson.JSON;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.metadata.ChatResponseMetadata;
import org.springframework.ai.chat.metadata.Usage;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.stereotype.Component;

import java.lang.reflect.RecordComponent;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 将 Spring AI 的响应映射为领域响应对象。
 *
 * <p>provider 的 usage 明细从 {@link Usage#getNativeUsage()} 读取：OpenAI 原生
 * {@code Usage} record 提供 cached/audio/reasoning；网关没有返回的 text/image 等
 * 字段保持 null，由调用方标记 NOT_SUPPORTED，不用 0 冒充。</p>
 */
@Component
public class LlmResponseMapper {

    private static final String SYSTEM_FINGERPRINT_KEY = "system-fingerprint";

    public LlmResponse map(LlmResolvedModel resolvedModel, ChatResponse response, LlmBehaviorConfig behaviorConfig) {
        ChatResponseMetadata metadata = response == null ? null : response.getMetadata();
        Usage usage = metadata == null ? null : metadata.getUsage();

        Map<String, Object> extMetadata = new LinkedHashMap<>();
        if (metadata != null) {
            extMetadata.put("id", metadata.getId());
            extMetadata.put("model", metadata.getModel());
            extMetadata.put("rateLimit", metadata.getRateLimit());
            String systemFingerprint = systemFingerprint(metadata);
            if (systemFingerprint != null) {
                extMetadata.put("systemFingerprint", systemFingerprint);
            }
        }

        AssistantMessage output = response == null || response.getResult() == null
                ? null : response.getResult().getOutput();
        LlmReasoningExtractor.Extraction extraction = LlmReasoningExtractor.extract(
                output == null ? null : output.getText(),
                output == null ? Map.of() : output.getMetadata());

        return LlmResponse.builder()
                .model(responseModel(resolvedModel, metadata))
                .provider(resolvedModel.getConfig().getProvider())
                .text(extraction.text())
                .reasoning(extraction.reasoning())
                .finishReason(extractFinishReason(response))
                .usage(Boolean.TRUE.equals(behaviorConfig.getExtractUsage())
                        ? mapUsage(usage, resolvedModel) : null)
                .metadata(extMetadata)
                .build();
    }

    private String responseModel(LlmResolvedModel resolvedModel, ChatResponseMetadata metadata) {
        if (metadata != null && metadata.getModel() != null) {
            return metadata.getModel();
        }
        return resolvedModel.getConfig().getModel();
    }

    private String extractFinishReason(ChatResponse response) {
        if (response == null || response.getResult() == null || response.getResult().getMetadata() == null) {
            return null;
        }
        return response.getResult().getMetadata().getFinishReason();
    }

    /** 保持旧调用兼容：没有 resolved model 时上下文窗口未知。 */
    public LlmUsage mapUsage(Usage usage) {
        return mapUsage(usage, null);
    }

    /**
     * 完整回填 provider usage 明细；缺失字段保持 null。
     */
    public LlmUsage mapUsage(Usage usage, LlmResolvedModel resolvedModel) {
        if (usage == null) {
            return null;
        }
        Map<String, Object> nativeUsage = nativeUsage(usage.getNativeUsage());
        Map<String, Object> promptDetails = asMap(firstValue(nativeUsage,
                "prompt_tokens_details", "input_tokens_details", "promptTokensDetails", "promptTokenDetails"));
        Map<String, Object> completionDetails = asMap(firstValue(nativeUsage,
                "completion_tokens_details", "output_tokens_details", "completionTokensDetails",
                "completionTokenDetails"));

        Integer cachedPromptTokens = firstNumber(promptDetails, "cached_tokens", "cachedTokens");
        if (cachedPromptTokens == null) {
            cachedPromptTokens = firstNumber(nativeUsage,
                    "cached_tokens", "cachedTokens", "cache_read_input_tokens", "cacheReadInputTokens");
        }
        Integer reasoningTokens = firstNumber(completionDetails, "reasoning_tokens", "reasoningTokens");
        if (reasoningTokens == null) {
            reasoningTokens = firstNumber(nativeUsage, "reasoning_tokens", "reasoningTokens");
        }

        return LlmUsage.builder()
                .promptTokens(usage.getPromptTokens())
                .completionTokens(usage.getCompletionTokens())
                .totalTokens(usage.getTotalTokens())
                .cachedPromptTokens(cachedPromptTokens)
                .promptTextTokens(firstNumber(promptDetails, "text_tokens", "textTokens"))
                .promptAudioTokens(firstNumber(promptDetails, "audio_tokens", "audioTokens"))
                .promptImageTokens(firstNumber(promptDetails, "image_tokens", "imageTokens"))
                .completionTextTokens(firstNumber(completionDetails, "text_tokens", "textTokens"))
                .completionAudioTokens(firstNumber(completionDetails, "audio_tokens", "audioTokens"))
                .reasoningTokens(reasoningTokens)
                .contextWindowTokens(contextWindowTokens(resolvedModel))
                .build();
    }

    /**
     * Spring AI 把 OpenAI 的 {@code system_fingerprint} 放在响应 metadata 的
     * {@code system-fingerprint} 键；缺失返回 null。
     */
    public String systemFingerprint(ChatResponseMetadata metadata) {
        if (metadata == null || !metadata.containsKey(SYSTEM_FINGERPRINT_KEY)) {
            return null;
        }
        try {
            Object value = metadata.get(SYSTEM_FINGERPRINT_KEY);
            if (value == null) {
                return null;
            }
            String text = String.valueOf(value);
            return text.isBlank() ? null : text;
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    /**
     * 只使用模型显式配置的窗口；未配置返回 null，禁止用默认值伪造占用率分母。
     */
    private Integer contextWindowTokens(LlmResolvedModel resolvedModel) {
        if (resolvedModel != null && resolvedModel.getConfig() != null
                && resolvedModel.getConfig().getContextWindowTokens() != null
                && resolvedModel.getConfig().getContextWindowTokens() > 0) {
            return resolvedModel.getConfig().getContextWindowTokens();
        }
        return null;
    }

    /**
     * 把 provider 原生 usage 归一化为 Map。OpenAI Spring AI 返回嵌套 record，
     * 其他 provider 可能返回 Map 或 JSON；统一按字段名读取。
     */
    private Map<String, Object> nativeUsage(Object raw) {
        if (raw == null) {
            return Map.of();
        }
        if (raw instanceof Map<?, ?> map) {
            return stringKeyed(map);
        }
        if (raw.getClass().isRecord()) {
            Map<String, Object> values = new LinkedHashMap<>();
            for (RecordComponent component : raw.getClass().getRecordComponents()) {
                try {
                    values.put(component.getName(), component.getAccessor().invoke(raw));
                } catch (Exception ignored) {
                    // 单个字段读取失败不影响其余用量明细。
                }
            }
            return values;
        }
        try {
            Object parsed = JSON.parseObject(JSON.toJSONString(raw));
            if (parsed instanceof Map<?, ?> map) {
                return stringKeyed(map);
            }
        } catch (RuntimeException ignored) {
            // 非 JSON 兼容对象：视为无明细。
        }
        return Map.of();
    }

    private Map<String, Object> asMap(Object raw) {
        if (raw == null) {
            return Map.of();
        }
        if (raw instanceof Map<?, ?> map) {
            return stringKeyed(map);
        }
        if (raw.getClass().isRecord()) {
            return nativeUsage(raw);
        }
        return Map.of();
    }

    private Map<String, Object> stringKeyed(Map<?, ?> map) {
        Map<String, Object> values = new LinkedHashMap<>();
        map.forEach((key, value) -> {
            if (key != null) {
                values.put(String.valueOf(key), value);
            }
        });
        return values;
    }

    private Object firstValue(Map<String, Object> map, String... keys) {
        if (map == null || keys == null) {
            return null;
        }
        for (String key : keys) {
            if (map.containsKey(key)) {
                return map.get(key);
            }
        }
        return null;
    }

    private Integer firstNumber(Map<String, Object> map, String... keys) {
        Object value = firstValue(map, keys);
        if (value instanceof Number number) {
            return number.intValue();
        }
        if (value instanceof String text && !text.isBlank()) {
            try {
                return Integer.parseInt(text.trim());
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return null;
    }
}
