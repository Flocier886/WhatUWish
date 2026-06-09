package com.flocier.domain.agent.runtime.agent.tool;

import java.util.Map;

public interface McpToolAccessor {

    Map<String, Object> getToolInfo(String toolKey);
}
