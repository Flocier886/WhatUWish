package com.flocier.domain.agent.runtime.agent.tool.impl;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.McpToolAccessor;
import lombok.RequiredArgsConstructor;

import java.util.LinkedHashMap;
import java.util.Map;

@RequiredArgsConstructor
public class McpToolAdapter implements BaseTool {

    private final String name;
    private final String description;
    private final Object params;
    private final String mcpToolKey;
    private final McpToolAccessor mcpToolAccessor;

    @Override
    public String name() {
        return name;
    }

    @Override
    public String description() {
        return description;
    }

    @Override
    public Object params() {
        return params;
    }

    @Override
    public Object execute(Object input, AgentContext context) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("type", "mcp");
        result.put("toolKey", mcpToolKey);
        result.put("toolInfo", mcpToolAccessor.getToolInfo(mcpToolKey));
        result.put("input", input);
        result.put("status", "placeholder");
        return result;
    }
}
