package com.flocier.domain.agent.runtime.agent.tool;

import com.flocier.domain.agent.runtime.agent.AgentContext;

public interface ToolRunner {

    ToolExecutionResult run(ToolCollection toolCollection, ToolInvokeRequest request, AgentContext context);
}
