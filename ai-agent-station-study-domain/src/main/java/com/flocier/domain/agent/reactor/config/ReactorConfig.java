package com.flocier.domain.agent.reactor.config;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.TypeReference;
import com.flocier.domain.agent.runtime.skill.SkillRuntimeOptions;
import com.flocier.domain.agent.runtime.llm.config.LlmBehaviorConfig;
import com.flocier.domain.agent.runtime.llm.config.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.config.LlmProviderConfig;
import com.flocier.domain.agent.runtime.llm.config.LlmSettings;
import lombok.Getter;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.util.StringUtils;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;

@Slf4j
@Getter
@Configuration
public class ReactorConfig {

    private static final java.util.List<String> DEFAULT_SKILL_SCRIPT_RUNTIMES =
            java.util.List.of("python", "node", "shell", "powershell", "bat");

    private static final String DEFAULT_REACT_SYSTEM_PROMPT =
            "你是一个 ReAct Agent。\n"
                    + "当前任务：{{task}}\n"
                    + "用户原话：{{query}}\n"
                    + "当前步骤：{{current_step}}/{{max_step}}\n\n"
                    + "会话级记忆：\n{{memory_prompt}}\n\n"
                    + "可用工具：\n{{tool_list}}\n\n"
                    + "当前运行内工作记忆：\n{{memory}}\n\n"
                    + "请先判断是否需要继续调用工具。\n"
                    + "如果用户明确要求使用工具，或当前任务依赖工具结果，请优先通过原生 tool calling 选择一个或多个合适工具，不要在文本中输出工具计划 JSON。\n"
                    + "如果任务已经完成，直接输出自然语言结论，不要继续调用工具，也不要输出 JSON 包装。\n"
                    + "如果任务尚未完成，请直接通过 assistant tool calls 返回要调用的工具和参数。";

    private static final String DEFAULT_REACT_NEXT_STEP_PROMPT =
            "你是一个 ReAct Agent，继续后续轮次思考。\n"
                    + "当前任务：{{task}}\n"
                    + "用户原话：{{query}}\n"
                    + "当前步骤：{{current_step}}/{{max_step}}\n\n"
                    + "上一轮关键思考：\n{{last_thought}}\n\n"
                    + "上一轮关键观察：\n{{last_observation}}\n\n"
                    + "会话级记忆：\n{{memory_prompt}}\n\n"
                    + "可用工具：\n{{tool_list}}\n\n"
                    + "当前运行内工作记忆：\n{{memory}}\n\n"
                    + "请判断任务是否已经完成。\n"
                    + "如果已经完成，直接输出自然语言结论，不要输出 JSON。\n"
                    + "如果尚未完成，请继续通过原生 tool calling 选择下一轮要调用的工具和参数，不要在文本中输出 toolPlanList 或任何 JSON 计划。";

    private Map<String, String> reactSystemPromptMap = new HashMap<>();
    @Value("${reactor.agent.react.system-prompt-map:{}}")
    public void setReactSystemPromptMap(String raw) {
        this.reactSystemPromptMap = parseStringMap(raw);
    }

    private Map<String, String> reactNextStepPromptMap = new HashMap<>();
    @Value("${reactor.agent.react.next-step-prompt-map:{}}")
    public void setReactNextStepPromptMap(String raw) {
        this.reactNextStepPromptMap = parseStringMap(raw);
    }

    @Value("${reactor.agent.react.model:}")
    private String reactModelName;

    @Value("${reactor.agent.react.max-step:6}")
    private Integer reactMaxSteps;

    @Value("${reactor.agent.react.temperature:0.2}")
    private Double reactTemperature;

    @Value("${reactor.agent.summary.model:}")
    private String summaryModelName;

    @Value("${reactor.agent.summary.temperature:0.2}")
    private Double summaryTemperature;

    @Value("${reactor.agent.summary.prompt:}")
    private String summaryPrompt;

    private Map<String, Map<String, Object>> toolConfigMap = new LinkedHashMap<>();
    @Value("${reactor.tool.tools:{}}")
    public void setToolConfigMap(String raw) {
        this.toolConfigMap = parseObjectMap(raw);
    }

    private Map<String, Object> toolDefaults = new LinkedHashMap<>();
    @Value("${reactor.tool.defaults:{}}")
    public void setToolDefaults(String raw) {
        this.toolDefaults = parseFlatObjectMap(raw);
    }

    private SkillRuntimeOptions skillRuntimeOptions = SkillRuntimeOptions.builder()
            .enabled(false)
            .directories(java.util.List.of("runtime/skills"))
            .reactEnabled(true)
            .workflowEnabled(false)
            .maxReadChars(16000)
            .maxListEntries(20)
            .maxSearchMatches(20)
            .maxExecutionSteps(3)
            .defaultScriptTimeoutSeconds(30)
            .maxScriptTimeoutSeconds(120)
            .allowedScriptRuntimes(DEFAULT_SKILL_SCRIPT_RUNTIMES)
            .compatibilityCheckEnabled(true)
            .allowFullContentRead(true)
            .scriptActionsEnabled(true)
            .masterStyleToolsEnabled(true)
            .legacySkillExecuteToolEnabled(false)
            .build();
    @Value("${reactor.skill.runtime:{}}")
    public void setSkillRuntimeOptions(String raw) {
        this.skillRuntimeOptions = parseSkillRuntimeOptions(raw);
    }

    private LlmSettings llmSettings = LlmSettings.builder().build();
    @Value("${reactor.llm.settings:{}}")
    public void setLlmSettings(String raw) {
        this.llmSettings = parseLlmSettings(raw);
    }

    public String resolveReactSystemPrompt() {
        return normalizeReactPrompt(reactSystemPromptMap.get("default"), DEFAULT_REACT_SYSTEM_PROMPT);
    }

    public String resolveReactNextStepPrompt() {
        return normalizeReactPrompt(reactNextStepPromptMap.get("default"), DEFAULT_REACT_NEXT_STEP_PROMPT);
    }

    public String resolveSummaryPrompt() {
        return summaryPrompt == null ? "" : summaryPrompt;
    }

    public java.util.List<String> getDefaultEnabledTools() {
        Object value = toolDefaults.get("enabledTools");
        if (value instanceof java.util.List<?> list) {
            java.util.List<String> result = new java.util.ArrayList<>();
            for (Object item : list) {
                result.add(String.valueOf(item));
            }
            return result;
        }
        return java.util.List.of();
    }

    private static Map<String, String> parseStringMap(String json) {
        if (!StringUtils.hasText(json) || "{}".equals(json.trim())) {
            return new HashMap<>();
        }
        return JSON.parseObject(json, new TypeReference<Map<String, String>>() {
        });
    }

    private static Map<String, Map<String, Object>> parseObjectMap(String json) {
        if (!StringUtils.hasText(json) || "{}".equals(json.trim())) {
            return new LinkedHashMap<>();
        }
        Map<String, Object> root = JSON.parseObject(json, new TypeReference<Map<String, Object>>() {
        });
        Map<String, Map<String, Object>> result = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : root.entrySet()) {
            result.put(entry.getKey(), asMap(entry.getValue()));
        }
        return result;
    }

    private static Map<String, Object> parseFlatObjectMap(String json) {
        if (!StringUtils.hasText(json) || "{}".equals(json.trim())) {
            return new LinkedHashMap<>();
        }
        return JSON.parseObject(json, new TypeReference<Map<String, Object>>() {
        });
    }

    private static LlmSettings parseLlmSettings(String json) {
        if (!StringUtils.hasText(json) || "{}".equals(json.trim())) {
            return LlmSettings.builder().build();
        }

        Map<String, Object> root = JSON.parseObject(json, new TypeReference<Map<String, Object>>() {
        });
        Map<String, Object> defaults = asMap(root.get("defaults"));
        Map<String, Object> behavior = asMap(root.get("behavior"));
        Map<String, Object> modelsRaw = asMap(root.get("models"));
        Map<String, Object> providersRaw = asMap(root.get("providers"));

        Map<String, LlmModelConfig> models = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : modelsRaw.entrySet()) {
            Map<String, Object> item = asMap(entry.getValue());
            models.put(entry.getKey(), LlmModelConfig.builder()
                    .provider(asString(item.get("provider")))
                    .model(asString(item.get("model")))
                    .baseUrl(asString(item.get("baseUrl")))
                    .apiKey(asString(item.get("apiKey")))
                    .interfacePath(asString(item.get("interfacePath")))
                    .temperature(asDouble(item.get("temperature")))
                    .maxTokens(asInteger(item.get("maxTokens")))
                    .timeoutSeconds(asInteger(item.get("timeoutSeconds")))
                    .extParams(asMap(item.get("extParams")))
                    .build());
        }

        Map<String, LlmProviderConfig> providers = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : providersRaw.entrySet()) {
            Map<String, Object> item = asMap(entry.getValue());
            providers.put(entry.getKey(), LlmProviderConfig.builder()
                    .baseUrl(asString(item.get("baseUrl")))
                    .apiKey(asString(item.get("apiKey")))
                    .interfacePath(asString(item.get("interfacePath")))
                    .extParams(asMap(item.get("extParams")))
                    .build());
        }

        return LlmSettings.builder()
                .defaultModel(asString(defaults.get("model")))
                .models(models)
                .providers(providers)
                .behavior(LlmBehaviorConfig.builder()
                        .extractUsage(asBoolean(behavior.get("extractUsage"), true))
                        .logRawResponse(asBoolean(behavior.get("logRawResponse"), false))
                        .enableFallback(asBoolean(behavior.get("enableFallback"), false))
                        .build())
                .build();
    }

    private static SkillRuntimeOptions parseSkillRuntimeOptions(String json) {
        if (!StringUtils.hasText(json) || "{}".equals(json.trim())) {
            return SkillRuntimeOptions.builder()
                    .enabled(false)
                    .directories(java.util.List.of("runtime/skills"))
                    .reactEnabled(true)
                    .workflowEnabled(false)
                    .maxReadChars(16000)
                    .maxListEntries(20)
                    .maxSearchMatches(20)
                    .maxExecutionSteps(3)
                    .defaultScriptTimeoutSeconds(30)
                    .maxScriptTimeoutSeconds(120)
                    .allowedScriptRuntimes(DEFAULT_SKILL_SCRIPT_RUNTIMES)
                    .compatibilityCheckEnabled(true)
                    .allowFullContentRead(true)
                    .scriptActionsEnabled(true)
                    .masterStyleToolsEnabled(true)
                    .legacySkillExecuteToolEnabled(false)
                    .build();
        }
        Map<String, Object> root = JSON.parseObject(json, new TypeReference<Map<String, Object>>() {
        });
        return SkillRuntimeOptions.builder()
                .enabled(asBoolean(root.get("enabled"), false))
                .directories(asStringList(root.get("directories")))
                .reactEnabled(asBoolean(root.get("reactEnabled"), true))
                .workflowEnabled(asBoolean(root.get("workflowEnabled"), false))
                .maxReadChars(defaultInt(asInteger(root.get("maxReadChars")), 16000))
                .maxListEntries(defaultInt(asInteger(root.get("maxListEntries")), 20))
                .maxSearchMatches(defaultInt(asInteger(root.get("maxSearchMatches")), 20))
                .maxExecutionSteps(defaultInt(asInteger(root.get("maxExecutionSteps")), 3))
                .defaultScriptTimeoutSeconds(defaultInt(asInteger(root.get("defaultScriptTimeoutSeconds")), 30))
                .maxScriptTimeoutSeconds(defaultInt(asInteger(root.get("maxScriptTimeoutSeconds")), 120))
                .allowedScriptRuntimes(defaultStringList(
                        root.get("allowedScriptRuntimes"),
                        DEFAULT_SKILL_SCRIPT_RUNTIMES
                ))
                .compatibilityCheckEnabled(asBoolean(root.get("compatibilityCheckEnabled"), true))
                .allowFullContentRead(asBoolean(root.get("allowFullContentRead"), true))
                .scriptActionsEnabled(asBoolean(root.get("scriptActionsEnabled"), true))
                .masterStyleToolsEnabled(asBoolean(root.get("masterStyleToolsEnabled"), true))
                .legacySkillExecuteToolEnabled(asBoolean(root.get("legacySkillExecuteToolEnabled"), false))
                .build();
    }

    private static Map<String, Object> asMap(Object raw) {
        if (raw instanceof Map<?, ?> rawMap) {
            Map<String, Object> result = new LinkedHashMap<>();
            rawMap.forEach((k, v) -> result.put(String.valueOf(k), v));
            return result;
        }
        return new LinkedHashMap<>();
    }

    private static String asString(Object raw) {
        return raw == null ? null : String.valueOf(raw);
    }

    private static Integer asInteger(Object raw) {
        if (raw == null) {
            return null;
        }
        if (raw instanceof Number number) {
            return number.intValue();
        }
        try {
            return Integer.parseInt(String.valueOf(raw));
        } catch (NumberFormatException e) {
            log.warn("failed to parse integer from reactor config value: {}", raw);
            return null;
        }
    }

    private static Double asDouble(Object raw) {
        if (raw == null) {
            return null;
        }
        if (raw instanceof Number number) {
            return number.doubleValue();
        }
        try {
            return Double.parseDouble(String.valueOf(raw));
        } catch (NumberFormatException e) {
            log.warn("failed to parse double from reactor config value: {}", raw);
            return null;
        }
    }

    private static Boolean asBoolean(Object raw, boolean defaultValue) {
        if (raw == null) {
            return defaultValue;
        }
        if (raw instanceof Boolean bool) {
            return bool;
        }
        return Boolean.parseBoolean(String.valueOf(raw));
    }

    private static java.util.List<String> asStringList(Object raw) {
        if (raw instanceof java.util.List<?> list) {
            java.util.List<String> result = new java.util.ArrayList<>();
            for (Object item : list) {
                result.add(String.valueOf(item));
            }
            return result;
        }
        return java.util.List.of();
    }

    private static java.util.List<String> defaultStringList(Object raw, java.util.List<String> defaultValue) {
        java.util.List<String> parsed = asStringList(raw);
        return parsed.isEmpty() ? defaultValue : parsed;
    }

    private static int defaultInt(Integer value, int defaultValue) {
        return value == null ? defaultValue : value;
    }

    /**
     * 历史配置里存在一版未显式暴露 memory_prompt 的旧模板。
     * 这里统一收口到新的规范模板，避免运行期再走隐式拼接。
     */
    private static String normalizeReactPrompt(String configuredPrompt, String defaultPrompt) {
        if (!StringUtils.hasText(configuredPrompt)) {
            return defaultPrompt;
        }
        if (!configuredPrompt.contains("{{memory_prompt}}")) {
            return defaultPrompt;
        }
        return configuredPrompt;
    }
}
