package com.flocier.domain.agent.runtime.agent.tool;

import com.flocier.domain.agent.reactor.config.ReactorConfig;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.impl.EchoTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.SkillExecuteTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.SkillGlobTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.SkillGrepTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.SkillListDirectoryTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.SkillReadTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.SkillScriptRunnerTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.SkillTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.McpToolAdapter;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolAdapter;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolClient;
import com.flocier.domain.agent.runtime.agent.tool.rich.deepsearch.DeepSearchStreamClient;
import com.flocier.domain.agent.runtime.agent.tool.rich.deepsearch.DeepSearchRuntimeFactService;
import com.flocier.domain.agent.runtime.agent.tool.rich.deepsearch.DeepSearchTool;
import com.flocier.domain.agent.runtime.agent.tool.rich.report.ReportInputArtifactResolver;
import com.flocier.domain.agent.runtime.agent.tool.rich.report.ReportRuntimeFactService;
import com.flocier.domain.agent.runtime.agent.tool.rich.report.ReportStreamClient;
import com.flocier.domain.agent.runtime.agent.tool.rich.report.ReportTool;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationInputArtifactResolver;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationRuntimeFactService;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationStreamClient;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationTool;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.ledger.service.LedgerFactService;
import com.flocier.domain.agent.runtime.skill.SkillExecutor;
import com.flocier.domain.agent.runtime.skill.SkillPathGuard;
import com.flocier.domain.agent.runtime.skill.SkillRegistry;
import jakarta.annotation.Resource;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

@Component
public class DefaultToolCollectionFactory implements ToolCollectionFactory {

    @Resource
    private ReactorConfig reactorConfig;
    @Resource
    private McpToolAccessor mcpToolAccessor;
    @Resource
    private PythonToolClient pythonToolClient;
    @Resource
    private DeepSearchStreamClient deepSearchStreamClient;
    @Resource
    private LedgerFactService ledgerFactService;
    @Resource
    private DeepSearchRuntimeFactService deepSearchRuntimeFactService;
    @Resource
    private ReportStreamClient reportStreamClient;
    @Resource
    private ReportInputArtifactResolver reportInputArtifactResolver;
    @Resource
    private ReportRuntimeFactService reportRuntimeFactService;
    @Resource
    private RuntimeEventPublisher runtimeEventPublisher;
    @Resource
    private ImageGenerationStreamClient imageGenerationStreamClient;
    @Resource
    private ImageGenerationInputArtifactResolver imageGenerationInputArtifactResolver;
    @Resource
    private ImageGenerationRuntimeFactService imageGenerationRuntimeFactService;
    @Resource
    private SkillRegistry skillRegistry;
    @Resource
    private SkillExecutor skillExecutor;
    @Resource
    private SkillPathGuard skillPathGuard;

    @Override
    public ToolCollection create(AgentContext context) {
        Map<String, Map<String, Object>> configuredTools = reactorConfig.getToolConfigMap();
        List<String> enabledTools = reactorConfig.getDefaultEnabledTools();
        List<BaseTool> tools = new ArrayList<>();

        for (String toolName : enabledTools) {
            Map<String, Object> config = configuredTools.get(toolName);
            if (config == null) {
                throw new IllegalStateException("Tool config not found: " + toolName);
            }
            if (!asBoolean(config.get("enabled"), true)) {
                throw new IllegalStateException("Tool is disabled: " + toolName);
            }

            String type = asString(config.get("type"));
            if (!StringUtils.hasText(type)) {
                throw new IllegalStateException("Tool type is missing: " + toolName);
            }

            tools.add(createTool(toolName, type, config));
        }

        appendSkillToolsIfNecessary(context, tools, configuredTools);

        return new ToolCollection(tools);
    }

    /**
     * 根据配置中的工具类型创建对应的运行时工具实例。
     */
    private BaseTool createTool(String toolName, String type, Map<String, Object> config) {
        return switch (type) {
            case "java" -> new EchoTool(
                    toolName,
                    description(toolName, config),
                    params(config)
            );
            case "python" -> new PythonToolAdapter(
                    toolName,
                    description(toolName, config),
                    params(config),
                    asString(config.get("pythonService")),
                    asString(config.get("pythonEndpoint")),
                    pythonToolClient
            );
            case "rich_python" -> new DeepSearchTool(
                    toolName,
                    description(toolName, config),
                    params(config),
                    asString(config.get("pythonService")),
                    asString(config.get("pythonEndpoint")),
                    deepSearchStreamClient,
                    ledgerFactService,
                    deepSearchRuntimeFactService
            );
            case "rich_report" -> new ReportTool(
                    toolName,
                    description(toolName, config),
                    params(config),
                    asString(config.get("pythonService")),
                    asString(config.get("pythonEndpoint")),
                    reportStreamClient,
                    reportInputArtifactResolver,
                    ledgerFactService,
                    reportRuntimeFactService,
                    runtimeEventPublisher
            );
            case "rich_image_generation" -> new ImageGenerationTool(
                    toolName,
                    description(toolName, config),
                    params(config),
                    asString(config.get("pythonService")),
                    asString(config.get("pythonEndpoint")),
                    imageGenerationStreamClient,
                    imageGenerationInputArtifactResolver,
                    ledgerFactService,
                    imageGenerationRuntimeFactService
            );
            case "mcp" -> new McpToolAdapter(
                    toolName,
                    description(toolName, config),
                    params(config),
                    asString(config.get("mcpToolKey")),
                    mcpToolAccessor
            );
            case "skill" -> new SkillTool(
                    toolName,
                    description(toolName, config),
                    params(config),
                    skillRegistry,
                    reactorConfig.getSkillRuntimeOptions()
            );
            case "skill_execute" -> new SkillExecuteTool(
                    toolName,
                    description(toolName, config),
                    params(config),
                    skillExecutor
            );
            case "skill_read" -> new SkillReadTool(
                    toolName,
                    description(toolName, config),
                    params(config),
                    skillRegistry,
                    reactorConfig.getSkillRuntimeOptions(),
                    skillPathGuard
            );
            case "skill_list_directory" -> new SkillListDirectoryTool(
                    toolName,
                    description(toolName, config),
                    params(config),
                    skillRegistry,
                    reactorConfig.getSkillRuntimeOptions(),
                    skillPathGuard
            );
            case "skill_glob" -> new SkillGlobTool(
                    toolName,
                    description(toolName, config),
                    params(config),
                    skillRegistry,
                    reactorConfig.getSkillRuntimeOptions(),
                    skillPathGuard
            );
            case "skill_grep" -> new SkillGrepTool(
                    toolName,
                    description(toolName, config),
                    params(config),
                    skillRegistry,
                    reactorConfig.getSkillRuntimeOptions(),
                    skillPathGuard
            );
            case "skill_script_runner" -> new SkillScriptRunnerTool(
                    toolName,
                    description(toolName, config),
                    params(config),
                    skillRegistry,
                    reactorConfig.getSkillRuntimeOptions(),
                    firstNonBlank(asString(config.get("pythonService")), defaultPythonService()),
                    firstNonBlank(asString(config.get("pythonEndpoint")), "/api/v1/tools/execute"),
                    pythonToolClient
            );
            default -> throw new IllegalStateException("Unsupported tool type: " + type + ", tool=" + toolName);
        };
    }

    /**
     * 当 skill runtime 开启并允许当前链路使用时，自动补充 skill 相关高阶工具。
     */
    private void appendSkillToolsIfNecessary(AgentContext context,
                                             List<BaseTool> tools,
                                             Map<String, Map<String, Object>> configuredTools) {
        if (reactorConfig.getSkillRuntimeOptions() == null
                || !reactorConfig.getSkillRuntimeOptions().isEnabled()
                || !reactorConfig.getSkillRuntimeOptions().isReactEnabled()
                || !reactorConfig.getSkillRuntimeOptions().isMasterStyleToolsEnabled()) {
            return;
        }
        addIfMissing(tools, "skill_tool", "skill", configuredTools.getOrDefault("skill_tool", defaultSkillToolConfig()));
        addIfMissing(tools, "skill_read_tool", "skill_read", configuredTools.getOrDefault("skill_read_tool", defaultSkillReadToolConfig()));
        addIfMissing(tools, "skill_list_directory_tool", "skill_list_directory", configuredTools.getOrDefault("skill_list_directory_tool", defaultSkillListDirectoryToolConfig()));
        addIfMissing(tools, "skill_glob_tool", "skill_glob", configuredTools.getOrDefault("skill_glob_tool", defaultSkillGlobToolConfig()));
        addIfMissing(tools, "skill_grep_tool", "skill_grep", configuredTools.getOrDefault("skill_grep_tool", defaultSkillGrepToolConfig()));
        addIfMissing(tools, "skill_script_runner_tool", "skill_script_runner", configuredTools.getOrDefault("skill_script_runner_tool", defaultSkillScriptRunnerToolConfig(configuredTools)));
        if (reactorConfig.getSkillRuntimeOptions().isLegacySkillExecuteToolEnabled()) {
            addIfMissing(tools, "skill_execute_tool", "skill_execute", configuredTools.getOrDefault("skill_execute_tool", defaultSkillExecuteToolConfig()));
        }
    }

    private void addIfMissing(List<BaseTool> tools, String toolName, String type, Map<String, Object> config) {
        if (!hasTool(tools, toolName)) {
            tools.add(createTool(toolName, type, config));
        }
    }

    private boolean hasTool(List<BaseTool> tools, String toolName) {
        return tools.stream().anyMatch(item -> toolName.equals(item.name()));
    }

    private Map<String, Object> defaultSkillToolConfig() {
        Map<String, Object> config = new java.util.LinkedHashMap<>();
        config.put("description", "查看已注册的 skill 能力信息，或读取某个 skill 的说明与限制");
        config.put("params", Map.of(
                "type", "object",
                "properties", Map.of(
                        "skill_name", Map.of("type", "string", "description", "要查看的 skill 名称，不传则列出全部"),
                        "include_content", Map.of("type", "boolean", "description", "是否返回 SKILL.md 与 prompt 内容")
                )
        ));
        return config;
    }

    private Map<String, Object> defaultSkillReadToolConfig() {
        Map<String, Object> config = new java.util.LinkedHashMap<>();
        config.put("description", "读取指定 skill 包内的文本文件，路径只能位于该 skill 包内。");
        config.put("params", Map.of(
                "type", "object",
                "properties", Map.of(
                        "skill_name", Map.of("type", "string", "description", "skill 名称"),
                        "path", Map.of("type", "string", "description", "相对 skill 包根目录的文件路径"),
                        "start_line", Map.of("type", "integer", "description", "起始行，默认 1"),
                        "line_count", Map.of("type", "integer", "description", "读取行数，默认 120")
                ),
                "required", List.of("skill_name", "path")
        ));
        return config;
    }

    private Map<String, Object> defaultSkillListDirectoryToolConfig() {
        Map<String, Object> config = new java.util.LinkedHashMap<>();
        config.put("description", "列出指定 skill 包内目录，路径只能位于该 skill 包内。");
        config.put("params", Map.of(
                "type", "object",
                "properties", Map.of(
                        "skill_name", Map.of("type", "string", "description", "skill 名称"),
                        "path", Map.of("type", "string", "description", "相对 skill 包根目录的目录路径"),
                        "max_depth", Map.of("type", "integer", "description", "最大目录深度，默认 2")
                ),
                "required", List.of("skill_name")
        ));
        return config;
    }

    private Map<String, Object> defaultSkillGlobToolConfig() {
        Map<String, Object> config = new java.util.LinkedHashMap<>();
        config.put("description", "在指定 skill 包内按 glob 模式查找文件。");
        config.put("params", Map.of(
                "type", "object",
                "properties", Map.of(
                        "skill_name", Map.of("type", "string", "description", "skill 名称"),
                        "path", Map.of("type", "string", "description", "搜索起点，相对 skill 包根目录"),
                        "pattern", Map.of("type", "string", "description", "glob 模式，例如 **/*.md")
                ),
                "required", List.of("skill_name", "pattern")
        ));
        return config;
    }

    private Map<String, Object> defaultSkillGrepToolConfig() {
        Map<String, Object> config = new java.util.LinkedHashMap<>();
        config.put("description", "在指定 skill 包内搜索文本内容。");
        config.put("params", Map.of(
                "type", "object",
                "properties", Map.of(
                        "skill_name", Map.of("type", "string", "description", "skill 名称"),
                        "path", Map.of("type", "string", "description", "文件或目录路径，相对 skill 包根目录"),
                        "pattern", Map.of("type", "string", "description", "搜索关键词或正则"),
                        "regex", Map.of("type", "boolean", "description", "是否按正则搜索"),
                        "case_sensitive", Map.of("type", "boolean", "description", "是否大小写敏感")
                ),
                "required", List.of("skill_name", "pattern")
        ));
        return config;
    }

    private Map<String, Object> defaultSkillScriptRunnerToolConfig(Map<String, Map<String, Object>> configuredTools) {
        Map<String, Object> baseRunner = configuredTools.getOrDefault("skill_script_runner", Map.of());
        Map<String, Object> config = new java.util.LinkedHashMap<>();
        config.put("description", "执行指定 skill 已注册的脚本。只能传 skill_name 和 script_name，不能传任意脚本路径。");
        config.put("pythonService", firstNonBlank(asString(baseRunner.get("pythonService")), defaultPythonService()));
        config.put("pythonEndpoint", firstNonBlank(asString(baseRunner.get("pythonEndpoint")), "/api/v1/tools/execute"));
        config.put("params", Map.of(
                "type", "object",
                "properties", Map.of(
                        "skill_name", Map.of("type", "string", "description", "skill 名称"),
                        "script_name", Map.of("type", "string", "description", "已注册脚本名称"),
                        "arguments", Map.of("type", "object", "description", "传给脚本的结构化参数"),
                        "argv", Map.of("type", "array", "description", "可选命令行参数"),
                        "timeout_seconds", Map.of("type", "integer", "description", "本次执行超时秒数")
                ),
                "required", List.of("skill_name", "script_name")
        ));
        return config;
    }

    private Map<String, Object> defaultSkillExecuteToolConfig() {
        Map<String, Object> config = new java.util.LinkedHashMap<>();
        config.put("description", "兼容或高级封装入口：在独立 skill 子链路中执行已注册 skill。普通 skill 使用优先选择 skill_tool、skill_read_tool、skill_grep_tool 和 skill_script_runner_tool。");
        config.put("params", Map.of(
                "type", "object",
                "properties", Map.of(
                        "skill_name", Map.of("type", "string", "description", "要执行的 skill 名称"),
                        "task", Map.of("type", "string", "description", "本次 skill 的任务描述"),
                        "arguments", Map.of("type", "object", "description", "传给该 skill 的结构化参数")
                ),
                "required", List.of("skill_name")
        ));
        return config;
    }

    /**
     * 提取工具参数 schema，供 LLM 侧构建函数调用描述。
     */
    private Object params(Map<String, Object> config) {
        Object value = config.get("params");
        return value == null ? Map.of() : value;
    }

    private String description(String toolName, Map<String, Object> config) {
        String description = asString(config.get("description"));
        return StringUtils.hasText(description) ? description : toolName;
    }

    private String asString(Object raw) {
        return raw == null ? null : String.valueOf(raw);
    }

    private String firstNonBlank(String first, String second) {
        return StringUtils.hasText(first) ? first : second;
    }

    private String defaultPythonService() {
        return "http://localhost:18081";
    }

    private boolean asBoolean(Object raw, boolean defaultValue) {
        if (raw == null) {
            return defaultValue;
        }
        if (raw instanceof Boolean bool) {
            return bool;
        }
        return Boolean.parseBoolean(String.valueOf(raw));
    }
}
