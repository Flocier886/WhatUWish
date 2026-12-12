package com.flocier.domain.agent.runtime.llm;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 单个可用模型配置。
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class LlmModelConfig {

    /**
     * provider 标识，便于后续做多 provider 合并。
     */
    private String provider;

    /**
     * 具体模型名。
     */
    private String model;

    /**
     * OpenAI-compatible baseUrl。
     */
    private String baseUrl;

    /**
     * 调用密钥。
     */
    private String apiKey;

    /**
     * chat completions 接口路径。
     */
    private String interfacePath;

    /**
     * 默认温度。
     */
    private Double temperature;

    /**
     * 默认最大输出 token。
     */
    private Integer maxTokens;

    /**
     * 模型上下文窗口（输入 + 输出）；用于 ContextUsage 的分母。
     * 未配置时由观测链使用声明的默认窗口，不从 provider 响应反推。
     */
    private Integer contextWindowTokens;

    /**
     * 单次 LLM 调用的总超时（秒）；未配置时由 YamlLlmModelResolver 取 600。
     */
    private Integer timeoutSeconds;

    /** 建连超时（秒），默认 10。 */
    private Integer connectTimeoutSeconds;

    /** 读超时（秒），默认与总超时一致。 */
    private Integer readTimeoutSeconds;

    /**
     * 是否允许模型在同一轮返回多个 tool call。
     * 默认 true；模型不支持并行时按模型显式设为 false。
     */
    private Boolean parallelToolCalls;

    /**
     * 额外透传参数。
     */
    @Builder.Default
    private Map<String, Object> extParams = new LinkedHashMap<>();

    /**
     * 主模型耗尽重试后依次尝试的备用模型别名；空表示不启用备用链。
     * 仅在 {@code behavior.enableFallback=true} 时生效。
     */
    @Builder.Default
    private List<String> fallbackModels = new ArrayList<>();
}
