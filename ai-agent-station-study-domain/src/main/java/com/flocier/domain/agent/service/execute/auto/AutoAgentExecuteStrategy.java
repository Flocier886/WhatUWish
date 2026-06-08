package com.flocier.domain.agent.service.execute.auto;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.model.entity.AutoAgentExecuteResultEntity;
import com.flocier.domain.agent.model.entity.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.memory.MemoryFacade;
import com.flocier.domain.agent.service.execute.auto.step.factory.DefaultAutoAgentExecuteStrategyFactory;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;

/**
 * 工作流域内部的自主执行模板。
 * 该类不再作为对外执行策略入口，只由 workflow 应用编排层内部路由调用。
 */
@Service("autoAgentExecuteStrategy")
@Slf4j
public class AutoAgentExecuteStrategy {
    private static final int AUTO_MEMORY_WINDOW_SIZE = 12;
    private static final int AUTO_MEMORY_RECENT_ROUNDS = 6;

    @Resource
    private DefaultAutoAgentExecuteStrategyFactory defaultAutoAgentExecuteStrategyFactory;
    @Resource
    private MemoryFacade memoryFacade;

    public void execute(ExecuteCommandEntity requestParameter, ResponseBodyEmitter emitter, AgentContext agentContext) throws Exception {
        StrategyHandler<ExecuteCommandEntity, DefaultAutoAgentExecuteStrategyFactory.DynamicContext, String> executeHandler =
                defaultAutoAgentExecuteStrategyFactory.workflowStrategyHandler();

        DefaultAutoAgentExecuteStrategyFactory.DynamicContext dynamicContext = new DefaultAutoAgentExecuteStrategyFactory.DynamicContext();
        dynamicContext.setMaxStep(requestParameter.getMaxStep() != null ? requestParameter.getMaxStep() : 3);
        dynamicContext.setExecutionHistory(new StringBuilder());
        dynamicContext.setCurrentTask(memoryFacade.buildPromptWithMemory(
                requestParameter.getMessage(),
                requestParameter.getSessionId(),
                AUTO_MEMORY_RECENT_ROUNDS));
        dynamicContext.setValue("agentContext", agentContext);
        dynamicContext.setValue("emitter", emitter);

        String result = executeHandler.apply(requestParameter, dynamicContext);
        appendShortTermMemory(requestParameter, dynamicContext, result);

        AutoAgentExecuteResultEntity completeResult =
                AutoAgentExecuteResultEntity.createCompleteResult(requestParameter.getSessionId());
        writeResult(agentContext, emitter, completeResult);
    }

    private void appendShortTermMemory(ExecuteCommandEntity requestParameter,
                                       DefaultAutoAgentExecuteStrategyFactory.DynamicContext dynamicContext,
                                       String fallbackAnswer) {
        if (!StringUtils.hasText(requestParameter.getSessionId()) || !StringUtils.hasText(requestParameter.getMessage())) {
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
                requestParameter.getSessionId(),
                requestParameter.getMessage(),
                finalAnswer,
                AUTO_MEMORY_WINDOW_SIZE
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
