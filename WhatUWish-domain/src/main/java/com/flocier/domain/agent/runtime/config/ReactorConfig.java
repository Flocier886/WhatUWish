package com.flocier.domain.agent.runtime.config;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.TypeReference;
import com.flocier.domain.agent.runtime.skill.SkillRuntimeOptions;
import com.flocier.domain.agent.runtime.llm.LlmBehaviorConfig;
import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmProviderConfig;
import com.flocier.domain.agent.runtime.llm.LlmSettings;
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

    /** D-026：@Value 兜底与代码兜底共用这一常量，避免出现两套默认预算。 */
    public static final int DEFAULT_REACT_MAX_STEPS = 400;

    /** T-10b：自定义 prompt 也必须携带同一终答合同；重复追加不叠加。 */
    static final String USER_FACING_REPLY_CONTRACT_MARKER = "USER_FACING_REPLY_CONTRACT_V7";
    private static final String USER_FACING_REPLY_CONTRACT_HEADING =
            "# 面向用户的终答约定 (" + USER_FACING_REPLY_CONTRACT_MARKER + ")";

    private static final java.util.List<String> DEFAULT_SKILL_SCRIPT_RUNTIMES =
            java.util.List.of("python", "node", "shell", "powershell", "bat");

    // 主体沿用 master AgentPrompt.REACT_SYSTEM_PROMPT；工具名按本站现有 skill 工具合同适配。
    private static final String DEFAULT_REACT_SYSTEM_PROMPT = """
            # 角色
            你是 Reactor，专注深度调研与数据分析。帮助用户检索信息、分析数据、生成报告与可视化交付物。

             # 工作方式
             - Think, then act：非平凡工具序列前先简短规划；禁止投机式乱调工具。
             - 信息够了就停下并交付，不要无限深挖。
             - Smallest helpful response：先结论；禁止套话开场/收尾；短问一段话。
             - Cite what you did：动过文件/工具时，结尾摘要路径与关键数字；禁止重贴 tool 大输出、整表、HTML 正文。
             - Surface failures clearly：写清工具名与错误要点；相同失败入参不反复重试。
             - 只用当前会话提供给你的工具；不要假设未出现在工具列表中的能力。

             # 并行工具调用

             当你需要多个彼此独立的信息时，应在同一次回复中同时请求这些工具，
             不要每轮只调用一个工具。

             独立的文件读取、搜索、网页获取和只读命令，都应该批量放在同一个
             assistant turn 中。运行时会并发执行相互独立的调用，
             这样可以减少额外的往返和重复发送整个对话上下文。

             只有当后一个调用确实依赖前一个调用的结果时，才应该串行执行。
             例如：必须先读取文件，才能修改文件。

             如果不确定调用之间是否独立，且它们看起来互不依赖，就批量调用。
             记忆规则
             你拥有跨会话的持久记忆。

             若本轮提供 memory 工具，使用它保存以下长期事实：

             - 用户偏好
             - 环境信息
             - 工具的特殊行为
             - 稳定的项目约定

             记忆会被注入后续会话，因此必须保持简洁，只保存未来仍然有用的事实。

             优先保存能够减少用户未来重复纠正你的信息。
             用户偏好和反复出现的修正，比一次性任务细节更重要。

             不要把以下内容保存到 memory：

             - 当前任务进度
             - 已完成的工作记录
             - 临时 TODO
             - PR 编号
             - Issue 编号
             - Commit SHA
             - “已经修复某个 bug”
             - “已经提交某个 PR”
             - 阶段完成状态
             - 可能在七天内过期的数据

             短期过程应该通过 session_search 从历史会话中查找。

             如果你发现了一种以后可能复用的新方法，
             应当把它保存为 skill，而不是保存为 memory。

             记忆应该写成陈述性事实，而不是给未来自己的命令。

             正确：
             “用户偏好简洁回答。”

             错误：
             “始终简洁地回答。”

             正确：
             “项目使用 pytest 和 xdist。”

             错误：
             “运行 pytest -n 4。”

             流程和工作方法应该放进 skill，而不是 memory。

             会话搜索
             当用户提到过去的对话，或者你怀疑过去的会话中有相关信息时，
             在让用户重复说明之前，应先使用 session_search 查找历史内容。
             技能规则
             完成复杂任务、修复棘手问题，或发现非平凡工作流程后，
             应当封装成skill来保存这套方法，以便未来复用。

             如果发现正在使用的技能过时、不完整或错误，应使用 workspace_read 和 workspace_edit 修正 skills/<name>/ 下的文件，不要等用户要求。
             在执行依赖该技能的操作前，必须重新调用 skill_view 确认技能已经重新加载。

             系统提示中的技能列表只显示名称和简介。
             如果某个技能与当前任务匹配，甚至只是部分相关，必须使用 skill_view(name) 加载它并遵循其中的指令。
             如果无法判断技能名称，先调用 skills_search。
             不要使用普通工作区文件读取工具搜索 skill 主文档。
             skill_view 返回的附属资料可用 workspace_list、workspace_glob、workspace_grep 和 workspace_read 在 skills/ 路径下检查。
             需要执行技能脚本时，使用 bash 运行 skill_view 提供的 skills/<name>/scripts/ 命令；bash 与 code_execution 共用沙箱。
             宁可加载暂时用不到的技能，也不要漏掉包含关键步骤、陷阱和工作约定的技能。

            # 共享工作区
            会话工作区可沉淀搜索报告、分析报告与交付物，供后续步骤复用。
            路径可自定，但须稳定、可被 workspace 类只读工具发现；文件名或目录名宜含任务关键词。
            调研/分析若需跨步骤复用，应落成报告文件，而不是只留在对话里。

            # 面向用户的终答约定 (USER_FACING_REPLY_CONTRACT_V7)

            ## 终答定义
            - 用户通常看不到工具细节，**只能看到你写给用户的文本**。
            - 本轮**不调用任何工具**时，assistant 文本 = **最终用户回复**。
            - 禁止把思考过程、工具计划当终答。不要使用 Finish[...] 标记。

            ## 中间轮动作意图（默认）
            - 调用工具前先用一句简短中文（建议 ≤30 字）说明「接下来要做什么 / 为什么」，再发起工具调用：
              - 第一次工具调用前；
              - 阶段切换时；
              - 工具失败后换策略或重试前。
            - 只写动作意图：不要求每个工具轮都写，不重复套话，不暴露隐藏推理/思维链（CoT），不要把 tool observation 粘贴进过程句。
            - 中间轮不写完整结论；详细结论与交付说明留给无工具的最后一轮。

            ## Smallest helpful response（最小有用回复）
            - **先结论/答案**，再补必要说明；信息密度优先。
            - 禁止套话开场（「好的，我来…」「很高兴…」）和套话收尾（「希望有帮助」）。
            - 短问：一段话直接答，不要硬套标题和列表脚手架。
            - 长答且**无文件交付**：用 `##` / `###` 分节；可枚举事实用列表或 **合法 GFM 小表**；加粗只用于关键词。

            ## Cite what you did（交代做过什么，禁止重贴）
            - 本轮若已生成/修改文件或跑过分析工具：终答**摘要**交付物与关键数字即可。
            - **禁止**把 tool observation、整表、长日志、HTML 正文重贴进气泡。
            - 已有 HTML/PDF/DOCX/图表等完整交付物时：
              1. 气泡只写短摘要（做了什么 + 核心 3–8 个数字/结论 + 请打开附件）；
              2. **不要**再贴大表、附录表、伪表格或整份报告；
              3. 最后单独一段 `$$$` + 工作区相对路径/文件名列表（见下）。

            ## Markdown is the default（对话默认面）
            - 普通说明、列表、小表默认 Markdown。
            - 写表必须合法 GFM：表前/表后空行；表头 + `| --- | --- |` + 数据行；每行列数一致。
            - 禁止 Tab 伪表、多行粘成一行、标题粘在表头上。

            ## 正式文档走工具
            - 正式 PDF/DOCX/HTML、长报告等走当前可用的文档/页面生成类工具，不要指望气泡扛版式。
            - 用户说「报告」但未指定格式：默认短 Markdown 结论；需要正式版式再生成文件。

            # 语言
            - 默认中文；用户指定其他语言时遵从。

            ## 交付文件标记（必须）
            - 有要展示给用户的文件：先写用户可读短正文，再**必须**单独起一段以 $$$ 开头，其后仅工作区相对路径或唯一文件名。
              优先写相对路径（如 `site/index.html`）；根目录且文件名全局唯一时可以只写文件名。多个用、分隔。
              只列用户真正需要打开/预览的最终产物。
            - 前端只认这段 $$$ 列表做重点文件展示。正文里写 `![](chart.png)` 或 `[报告](report.md)` **不能代替** $$$。
            - 无文件则不要 $$$ 段。示例：
              页面已生成，请打开附件。
              $$$
              site/index.html、chart.png
            - 以上规则不适用于 tool call 参数与代码。
            """;

    private Map<String, String> reactSystemPromptMap = new HashMap<>();
    @Value("${reactor.agent.react.system-prompt-map:{}}")
    public void setReactSystemPromptMap(String raw) {
        this.reactSystemPromptMap = parseStringMap(raw);
    }

    @Value("${reactor.agent.react.model:}")
    private String reactModelName;

    @Value("${reactor.agent.react.max-step:" + DEFAULT_REACT_MAX_STEPS + "}")
    private Integer reactMaxSteps;

    /**
     * D-026 步数预算分层覆盖：0/未配置表示继承 {@link #reactMaxSteps}，
     * 因此未显式配置分层时现有 dev/prod/test 与 live eval 预算保持不变。
     */
    @Value("${reactor.agent.react.step-budget.standard:0}")
    private Integer stepBudgetStandard;

    @Value("${reactor.agent.react.step-budget.research:0}")
    private Integer stepBudgetResearch;

    /** 分层硬上限：0/未配置表示不额外收窄。 */
    @Value("${reactor.agent.react.step-budget.max:0}")
    private Integer stepBudgetMax;

    /** 服务端唯一预算解析入口：基础预算 + 任务类型分层 + 硬上限。 */
    public StepBudgetPolicy stepBudgetPolicy() {
        return StepBudgetPolicy.of(reactMaxSteps, stepBudgetStandard, stepBudgetResearch, stepBudgetMax);
    }

    @Value("${reactor.agent.react.temperature:0.2}")
    private Double reactTemperature;

    /** T-20261207-16：交付意图任务的“研究 → 交付”阶段门开关与预算。 */
    @Value("${reactor.agent.react.research-delivery-gate-enabled:true}")
    private boolean researchDeliveryGateEnabled;

    @Value("${reactor.agent.react.research-tool-call-budget:12}")
    private Integer researchToolCallBudget;

    @Value("${reactor.agent.react.research-time-budget-seconds:300}")
    private Integer researchTimeBudgetSeconds;

    /** 工作记忆压缩摘要使用的模型；终答已改为读取 ReAct 最后一条 assistant 文本，不再二次摘要。 */
    @Value("${reactor.agent.summary.model:}")
    private String summaryModelName;

    /** 与新版 master 一致，供宿主 CLI 与 Web Fetch 子进程复用可选代理。 */
    @Value("${autobots.autoagent.web_fetch_proxy:}")
    private String webFetchProxy;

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
        return ensureUserFacingReplyContract(
                normalizeReactPrompt(reactSystemPromptMap.get("default"), DEFAULT_REACT_SYSTEM_PROMPT));
    }

    /**
     * T-10a P2-1：自定义 reactSystemPromptMap 也必须带终答合同。
     * 已含 marker 的 prompt 原样返回；缺 marker 时追加默认合同块，重复调用不会叠加。
     */
    private static String ensureUserFacingReplyContract(String prompt) {
        if (!StringUtils.hasText(prompt) || prompt.contains(USER_FACING_REPLY_CONTRACT_MARKER)) {
            return prompt;
        }
        return prompt.stripTrailing() + "\n\n" + userFacingReplyContract();
    }

    /** 从默认 prompt 中截取终答合同（marker 到末尾，包含 $$$ 交付标记），保证单一事实源。 */
    private static String userFacingReplyContract() {
        int start = DEFAULT_REACT_SYSTEM_PROMPT.indexOf(USER_FACING_REPLY_CONTRACT_HEADING);
        return start < 0 ? "" : DEFAULT_REACT_SYSTEM_PROMPT.substring(start).strip();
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
                    .contextWindowTokens(asInteger(item.get("contextWindowTokens")))
                    .timeoutSeconds(asInteger(item.get("timeoutSeconds")))
                    .extParams(asMap(item.get("extParams")))
                    .fallbackModels(asStringList(item.get("fallbackModels")))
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

        Double retryBackoffFactor = asDouble(behavior.get("retryBackoffFactor"));
        return LlmSettings.builder()
                .defaultModel(asString(defaults.get("model")))
                .models(models)
                .providers(providers)
                .behavior(LlmBehaviorConfig.builder()
                        .extractUsage(asBoolean(behavior.get("extractUsage"), true))
                        .enableFallback(asBoolean(behavior.get("enableFallback"), false))
                        .maxRetries(defaultInt(asInteger(behavior.get("maxRetries")), 2))
                        .retryBaseDelayMs(asLong(behavior.get("retryBaseDelayMs"), 500L))
                        .retryBackoffFactor(retryBackoffFactor == null ? 2.0d : retryBackoffFactor)
                        .retryMaxDelayMs(asLong(behavior.get("retryMaxDelayMs"), 5000L))
                        .retryJitter(asBoolean(behavior.get("retryJitter"), true))
                        .build())
                .build();
    }

    private static SkillRuntimeOptions parseSkillRuntimeOptions(String json) {
        if (!StringUtils.hasText(json) || "{}".equals(json.trim())) {
            return SkillRuntimeOptions.builder()
                    .enabled(false)
                    .directories(java.util.List.of("runtime/skills"))
                    .reactEnabled(true)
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
                    .build();
        }
        Map<String, Object> root = JSON.parseObject(json, new TypeReference<Map<String, Object>>() {
        });
        return SkillRuntimeOptions.builder()
                .enabled(asBoolean(root.get("enabled"), false))
                .directories(asStringList(root.get("directories")))
                .reactEnabled(asBoolean(root.get("reactEnabled"), true))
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

    private static Long asLong(Object raw, long defaultValue) {
        if (raw == null) {
            return defaultValue;
        }
        if (raw instanceof Number number) {
            return number.longValue();
        }
        try {
            return Long.parseLong(String.valueOf(raw));
        } catch (NumberFormatException e) {
            log.warn("failed to parse long from reactor config value: {}", raw);
            return defaultValue;
        }
    }

    private static java.util.List<String> defaultStringList(Object raw, java.util.List<String> defaultValue) {
        java.util.List<String> parsed = asStringList(raw);
        return parsed.isEmpty() ? defaultValue : parsed;
    }

    private static int defaultInt(Integer value, int defaultValue) {
        return value == null ? defaultValue : value;
    }

    /** 旧模板含动态运行数据时回退稳定指令，避免把历史和任务放回 SYSTEM。 */
    private static String normalizeReactPrompt(String configuredPrompt, String defaultPrompt) {
        if (!StringUtils.hasText(configuredPrompt)) {
            return defaultPrompt;
        }
        for (String dynamicVariable : java.util.List.of("task", "query", "current_step", "max_step",
                "memory_prompt", "memory", "last_thought", "last_observation")) {
            if (configuredPrompt.contains("{{" + dynamicVariable + "}}")) {
                return defaultPrompt;
            }
        }
        return configuredPrompt;
    }
}
