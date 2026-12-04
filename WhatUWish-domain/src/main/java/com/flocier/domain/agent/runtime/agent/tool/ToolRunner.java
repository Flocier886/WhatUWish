package com.flocier.domain.agent.runtime.agent.tool;

import com.flocier.domain.agent.runtime.agent.AgentContext;

public interface ToolRunner {

    ToolExecutionResult run(ToolCollection toolCollection, ToolInvokeRequest request, AgentContext context);

    default PreparedToolExecution prepare(ToolCollection toolCollection, ToolInvokeRequest request, AgentContext context) {
        return PreparedToolExecution.legacy(toolCollection, request, java.time.Instant.now());
    }

    default ToolExecutionResult execute(PreparedToolExecution prepared, AgentContext context) {
        if (prepared == null || !prepared.isLegacy()) {
            throw new IllegalArgumentException("Prepared execution does not belong to the legacy ToolRunner path");
        }
        return run(prepared.getCompatibilityCollection(), prepared.getRequest(), context);
    }

    /**
     * 取消一个已预备但未完成的调用。默认只返回稳定结果；
     * 有账本生命周期的实现必须覆盖并把 RUNNING invocation 收口为 CANCELLED。
     */
    default ToolExecutionResult cancel(PreparedToolExecution prepared, AgentContext context) {
        if (prepared == null) {
            throw new IllegalArgumentException("Prepared tool execution is required");
        }
        if (!prepared.isReady()) {
            return prepared.getPreparationFailure();
        }
        return ToolCancellationResults.cancelled(prepared.getRequest(), prepared.getStartedAt());
    }

}
