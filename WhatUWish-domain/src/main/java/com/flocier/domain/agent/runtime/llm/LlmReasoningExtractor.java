package com.flocier.domain.agent.runtime.llm;

import org.springframework.util.StringUtils;

import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 从模型响应中抽取可展示的 reasoning，并把 {@code <think>} 段落从正文中剥离。
 *
 * <p>只消费网关实际返回的事实，不生成“思考”文案；没有 reasoning 时返回 null。</p>
 */
public final class LlmReasoningExtractor {

    /** 网关/模型常见的 reasoning 元数据键，按优先级排列。 */
    private static final String[] REASONING_METADATA_KEYS =
            {"reasoningContent", "reasoning", "thinking", "reasoning_content"};

    private static final Pattern THINK_BLOCK =
            Pattern.compile("(?is)<think(?:\\s[^>]*)?>(.*?)</think\\s*>");
    private static final Pattern THINK_TAG =
            Pattern.compile("(?is)</?think(?:\\s[^>]*)?>");

    private LlmReasoningExtractor() {
    }

    public static Extraction extract(String text, Map<String, Object> metadata) {
        String reasoning = metadataReasoning(metadata);
        String cleanText = stripThinkTags(text);
        if (!StringUtils.hasText(reasoning)) {
            reasoning = thinkBlockReasoning(text);
        }
        return new Extraction(normalize(reasoning), normalize(cleanText));
    }

    /** 从正文中移除 think 段落；正文没有 think 标签时保持原样。 */
    public static String stripThinkTags(String text) {
        if (!StringUtils.hasText(text)) {
            return text;
        }
        String withoutBlocks = THINK_BLOCK.matcher(text).replaceAll("");
        return THINK_TAG.matcher(withoutBlocks).replaceAll("").trim();
    }

    /** 只抽取 {@code <think>...</think>} 内容，供网关不返回原生 reasoning 时回退。 */
    public static String thinkBlockReasoning(String text) {
        if (!StringUtils.hasText(text)) {
            return null;
        }
        Matcher matcher = THINK_BLOCK.matcher(text);
        Set<String> segments = new LinkedHashSet<>();
        while (matcher.find()) {
            String segment = matcher.group(1);
            if (StringUtils.hasText(segment)) {
                segments.add(segment.trim());
            }
        }
        return segments.isEmpty() ? null : String.join("\n", segments);
    }

    private static String metadataReasoning(Map<String, Object> metadata) {
        if (metadata == null || metadata.isEmpty()) {
            return null;
        }
        for (String key : REASONING_METADATA_KEYS) {
            Object value = metadata.get(key);
            if (value == null) {
                continue;
            }
            String text = String.valueOf(value);
            if (StringUtils.hasText(text)) {
                return text;
            }
        }
        return null;
    }

    private static String normalize(String value) {
        return StringUtils.hasText(value) ? value.trim() : null;
    }

    /** reasoning 与清洗后的正文。 */
    public record Extraction(String reasoning, String text) {
    }
}
