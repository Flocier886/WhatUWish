package com.flocier.domain.agent.runtime.agent.tool.impl;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.McpToolAccessor;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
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
        return ToolResultPayload.builder()
                .success(true)
                .status("success")
                .toolResult("MCP 工具 " + name + " 已返回占位结果。")
                .llmObservation("MCP 工具 " + name + " 已返回占位结果，可根据 toolResult 查看详情。")
                .structuredOutput(result)
                .rawPayload(result)
                .build();
    }
}
