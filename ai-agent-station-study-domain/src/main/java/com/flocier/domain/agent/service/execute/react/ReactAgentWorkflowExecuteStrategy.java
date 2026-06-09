package com.flocier.domain.agent.service.execute.react;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.flocier.domain.agent.model.entity.AutoAgentExecuteResultEntity;
import com.flocier.domain.agent.model.entity.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.service.execute.react.step.factory.DefaultReactWorkflowStrategyFactory;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

@Slf4j
@Service
public class ReactAgentWorkflowExecuteStrategy {

    @Resource
    private DefaultReactWorkflowStrategyFactory defaultReactWorkflowStrategyFactory;

    public void execute(ExecuteCommandEntity commandEntity, AgentContext agentContext) throws Exception {
        StrategyHandler<ExecuteCommandEntity, DefaultReactWorkflowStrategyFactory.DynamicContext, String> handler =
                defaultReactWorkflowStrategyFactory.workflowStrategyHandler();
        String result = handler.apply(
                commandEntity,
                DefaultReactWorkflowStrategyFactory.DynamicContext.builder()
                        .agentContext(agentContext)
                        .build()
        );
        if (agentContext.getResultWriter() != null && agentContext.getAttribute("react.workflow.result.written") == null) {
            agentContext.getResultWriter().write(AutoAgentExecuteResultEntity.createSummaryResult(result, commandEntity.getSessionId()));
            agentContext.getResultWriter().write(AutoAgentExecuteResultEntity.createCompleteResult(commandEntity.getSessionId()));
        }
    }
}
