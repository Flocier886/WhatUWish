package com.flocier.domain.agent.runtime.agent.tool;

import org.springframework.stereotype.Component;

import java.util.LinkedHashMap;
import java.util.Map;

@Component
public class DefaultMcpToolAccessor implements McpToolAccessor {

    @Override
    public Map<String, Object> getToolInfo(String toolKey) {
        Map<String, Object> info = new LinkedHashMap<>();
        info.put("toolKey", toolKey);
        info.put("status", "placeholder");
        return info;
    }
}
