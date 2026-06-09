package com.flocier.domain.agent.runtime.agent.tool;

import com.flocier.domain.agent.reactor.config.ReactorConfig;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.impl.EchoTool;
import com.flocier.domain.agent.runtime.agent.tool.impl.McpToolAdapter;
import com.flocier.domain.agent.runtime.agent.tool.impl.PythonToolAdapter;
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

        return new ToolCollection(tools);
    }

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
                    asString(config.get("pythonEndpoint"))
            );
            case "mcp" -> new McpToolAdapter(
                    toolName,
                    description(toolName, config),
                    params(config),
                    asString(config.get("mcpToolKey")),
                    mcpToolAccessor
            );
            default -> throw new IllegalStateException("Unsupported tool type: " + type + ", tool=" + toolName);
        };
    }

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
