package com.flocier.domain.agent.runtime.llm;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * LLM token 用量对象。
 *
 * <p>只保存 provider 实际返回的字段：网关没有返回的明细保持 {@code null}，
 * 不用 0 冒充“未命中/不支持”。</p>
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class LlmUsage {

    private Integer promptTokens;

    private Integer completionTokens;

    private Integer totalTokens;

    /** 命中 prompt cache 的 token；网关未返回时为 null。 */
    private Integer cachedPromptTokens;

    /** prompt 中的文本 token；网关/框架未暴露时为 null。 */
    private Integer promptTextTokens;

    /** prompt 中的音频 token；网关/框架未暴露时为 null。 */
    private Integer promptAudioTokens;

    /** prompt 中的图片 token；网关/框架未暴露时为 null。 */
    private Integer promptImageTokens;

    /** completion 中的文本 token；网关/框架未暴露时为 null。 */
    private Integer completionTextTokens;

    /** completion 中的音频 token；网关/框架未暴露时为 null。 */
    private Integer completionAudioTokens;

    /** 推理 token；网关未返回时为 null。 */
    private Integer reasoningTokens;

    /** 模型上下文窗口；只来自模型显式配置，未配置为 null。 */
    private Integer contextWindowTokens;
}
