package com.flocier.domain.agent.service.execute.react.step;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.flocier.domain.agent.model.entity.ExecuteCommandEntity;
import com.flocier.domain.agent.model.entity.AutoAgentExecuteResultEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.summary.SummaryAgent;
import com.flocier.domain.agent.runtime.artifact.ArtifactSelectionResult;
import com.flocier.domain.agent.service.execute.react.step.factory.DefaultReactWorkflowStrategyFactory;
import org.springframework.stereotype.Service;

@Service
public class ReactWorkflowFinishNode extends AbstractReactWorkflowNode {

    @Override
    protected String doApply(ExecuteCommandEntity requestParameter, DefaultReactWorkflowStrategyFactory.DynamicContext dynamicContext) {
        AgentContext agentContext = agentContext(dynamicContext);
        String finalSummary = agentContext.getAttribute(SummaryAgent.FINAL_SUMMARY_KEY);
        if (finalSummary == null) {
            finalSummary = agentContext.getResult();
        }
        if (agentContext.getPrinter() != null) {
            agentContext.getPrinter().send("result", finalSummary);
        }
        if (agentContext.getResultWriter() != null) {
            agentContext.getResultWriter().write(summaryResult(agentContext, finalSummary, requestParameter.getSessionId()));
            agentContext.getResultWriter().write(AutoAgentExecuteResultEntity.createCompleteResult(requestParameter.getSessionId()));
            agentContext.setAttribute("react.workflow.result.written", Boolean.TRUE);
        }
        return finalSummary;
    }

    private AutoAgentExecuteResultEntity summaryResult(AgentContext context, String summary, String sessionId) {
        ArtifactSelectionResult selection = context.getAttribute(SummaryAgent.FINAL_ARTIFACT_SELECTION_KEY);
        return AutoAgentExecuteResultEntity.createSummaryResult(summary, sessionId, selection);
    }

    @Override
    public StrategyHandler<ExecuteCommandEntity, DefaultReactWorkflowStrategyFactory.DynamicContext, String> get(ExecuteCommandEntity requestParameter, DefaultReactWorkflowStrategyFactory.DynamicContext dynamicContext) {
        return defaultStrategyHandler;
    }
}
