package com.flocier.domain.agent.execute.react.step;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.execute.react.step.factory.DefaultReactWorkflowStrategyFactory;
import org.springframework.stereotype.Service;

@Service
public class ReactWorkflowFinishNode extends AbstractReactWorkflowNode {

    @Override
    protected String doApply(ExecuteCommandEntity requestParameter, DefaultReactWorkflowStrategyFactory.DynamicContext dynamicContext) {
        // 终答已由 ReactWorkflowRunAgentsNode 从 ReAct 记忆解析；这里不再做二次 LLM 总结。
        return agentContext(dynamicContext).getResult();
    }

    @Override
    public StrategyHandler<ExecuteCommandEntity, DefaultReactWorkflowStrategyFactory.DynamicContext, String> get(ExecuteCommandEntity requestParameter, DefaultReactWorkflowStrategyFactory.DynamicContext dynamicContext) {
        return defaultStrategyHandler;
    }
}
