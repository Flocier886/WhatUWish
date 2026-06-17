package com.flocier.domain.agent.runtime.agent.tool;

import com.flocier.domain.agent.reactor.config.ReactorConfig;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.impl.EchoTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.SkillExecuteTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.SkillTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.McpToolAdapter;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolAdapter;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolClient;
import com.flocier.domain.agent.runtime.skill.SkillExecutor;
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
    private SkillRegistry skillRegistry;
    @Resource
    private SkillExecutor skillExecutor;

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
                || !reactorConfig.getSkillRuntimeOptions().isReactEnabled()) {
            return;
        }
        if (hasTool(tools, "skill_tool")) {
            return;
        }
        Map<String, Object> skillToolConfig = configuredTools.get("skill_tool");
        if (skillToolConfig == null) {
            skillToolConfig = defaultSkillToolConfig();
        }
        Map<String, Object> skillExecuteConfig = configuredTools.get("skill_execute_tool");
        if (skillExecuteConfig == null) {
            skillExecuteConfig = defaultSkillExecuteToolConfig();
        }
        tools.add(createTool("skill_tool", "skill", skillToolConfig));
        tools.add(createTool("skill_execute_tool", "skill_execute", skillExecuteConfig));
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

    private Map<String, Object> defaultSkillExecuteToolConfig() {
        Map<String, Object> config = new java.util.LinkedHashMap<>();
        config.put("description", "执行一个已注册的 skill，让模型在受限工具集下完成更高阶的复合任务");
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
