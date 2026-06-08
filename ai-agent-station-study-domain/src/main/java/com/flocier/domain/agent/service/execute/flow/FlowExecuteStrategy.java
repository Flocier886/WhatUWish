package com.flocier.domain.agent.service.execute.flow;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.model.entity.AutoAgentExecuteResultEntity;
import com.flocier.domain.agent.model.entity.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.memory.MemoryFacade;
import com.flocier.domain.agent.service.execute.flow.step.factory.DefaultFlowAgentExecuteStrategyFactory;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

/**
 * 工作流域内部的顺序执行模板。
 * 该类不再作为对外执行策略入口，只由 workflow 应用编排层内部路由调用。
 */
@Slf4j
@Service("flowAgentExecuteStrategy")
public class FlowExecuteStrategy {
    private static final int FLOW_MEMORY_WINDOW_SIZE = 12;
    private static final int FLOW_MEMORY_RECENT_ROUNDS = 6;

    @Resource
    private DefaultFlowAgentExecuteStrategyFactory defaultFlowAgentExecuteStrategyFactory;
    @Resource
    private MemoryFacade memoryFacade;

    public void execute(ExecuteCommandEntity executeCommandEntity, ResponseBodyEmitter emitter, AgentContext agentContext) throws Exception {
        StrategyHandler<ExecuteCommandEntity, DefaultFlowAgentExecuteStrategyFactory.DynamicContext, String> executeHandler =
                defaultFlowAgentExecuteStrategyFactory.workflowStrategyHandler();

        DefaultFlowAgentExecuteStrategyFactory.DynamicContext dynamicContext = new DefaultFlowAgentExecuteStrategyFactory.DynamicContext();
        dynamicContext.setMaxStep(executeCommandEntity.getMaxStep() != null ? executeCommandEntity.getMaxStep() : 5);
        dynamicContext.setExecutionHistory(new StringBuilder());
        dynamicContext.setCurrentTask(memoryFacade.buildPromptWithMemory(
                executeCommandEntity.getMessage(),
                executeCommandEntity.getSessionId(),
                FLOW_MEMORY_RECENT_ROUNDS));
        dynamicContext.setValue("agentContext", agentContext);
        dynamicContext.setValue("emitter", emitter);

        String result = executeHandler.apply(executeCommandEntity, dynamicContext);
        appendShortTermMemory(executeCommandEntity, dynamicContext, result);

        AutoAgentExecuteResultEntity completeResult =
                AutoAgentExecuteResultEntity.createCompleteResult(executeCommandEntity.getSessionId());
        writeResult(agentContext, emitter, completeResult);
    }

    private void appendShortTermMemory(ExecuteCommandEntity executeCommandEntity,
                                       DefaultFlowAgentExecuteStrategyFactory.DynamicContext dynamicContext,
                                       String fallbackAnswer) {
        if (!StringUtils.hasText(executeCommandEntity.getSessionId()) || !StringUtils.hasText(executeCommandEntity.getMessage())) {
            return;
        }
        String finalAnswer = dynamicContext.getValue("finalSummary");
        if (!StringUtils.hasText(finalAnswer)) {
            finalAnswer = fallbackAnswer;
        }
        if (!StringUtils.hasText(finalAnswer)) {
            return;
        }
        memoryFacade.appendMemory(
                executeCommandEntity.getSessionId(),
                executeCommandEntity.getMessage(),
                finalAnswer,
                FLOW_MEMORY_WINDOW_SIZE
        );
    }

    private void writeResult(AgentContext agentContext, ResponseBodyEmitter emitter, AutoAgentExecuteResultEntity result) {
        if (agentContext != null && agentContext.getResultWriter() != null) {
            agentContext.getResultWriter().write(result);
            return;
        }
        if (emitter == null) {
            return;
        }
        try {
            emitter.send("data: " + JSON.toJSONString(result) + "\n\n");
        } catch (Exception e) {
            log.error("send complete result failed", e);
        }
    }
}
