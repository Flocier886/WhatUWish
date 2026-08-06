package com.flocier.domain.agent.runtime.agent.tool.rich;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;

/**
 * Rich Tool 的专属执行契约。
 *
 * <p>这类工具拥有长任务的执行生命周期，不能进入普通工具“执行结束后统一收尾”的路径。
 * 它仍然是 BaseTool，因此可被 ReAct 作为原生 tool calling 能力发现。</p>
 */
public interface RichTool extends BaseTool {

    ToolExecutionResult executeRich(ToolInvokeRequest request, AgentContext context);
}
