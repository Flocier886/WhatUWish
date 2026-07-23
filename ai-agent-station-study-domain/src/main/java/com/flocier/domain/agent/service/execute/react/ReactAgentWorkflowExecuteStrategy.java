package com.flocier.domain.agent.service.execute.react;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.flocier.domain.agent.model.entity.AutoAgentExecuteResultEntity;
import com.flocier.domain.agent.model.entity.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.summary.SummaryAgent;
import com.flocier.domain.agent.runtime.artifact.ArtifactSelectionResult;
import com.flocier.domain.agent.runtime.memory.MemoryFacade;
import com.flocier.domain.agent.service.execute.react.step.factory.DefaultReactWorkflowStrategyFactory;
import com.flocier.domain.ledger.service.LedgerFactService;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.UUID;

@Slf4j
@Service
public class ReactAgentWorkflowExecuteStrategy {

    @Resource
    private DefaultReactWorkflowStrategyFactory defaultReactWorkflowStrategyFactory;
    @Resource
    private LedgerFactService ledgerFactService;
    @Resource
    private MemoryFacade memoryFacade;

    public void execute(ExecuteCommandEntity commandEntity, AgentContext agentContext) throws Exception {
        prepareLedgerContext(commandEntity, agentContext);
        ledgerFactService.recordRunStarted(agentContext, commandEntity.getAiAgentId(), "react_workflow");
        StrategyHandler<ExecuteCommandEntity, DefaultReactWorkflowStrategyFactory.DynamicContext, String> handler =
                defaultReactWorkflowStrategyFactory.workflowStrategyHandler();
        try {
            String memoryPrompt = memoryFacade.buildMemoryPrompt(
                    commandEntity.getSessionId(),
                    agentContext == null ? null : (String) agentContext.getAttribute("runId"),
                    agentContext == null ? null : agentContext.getRequestId()
            );
            agentContext.setTask(commandEntity.getMessage());
            agentContext.setMemoryPrompt(memoryPrompt);

            String result = handler.apply(
                    commandEntity,
                    DefaultReactWorkflowStrategyFactory.DynamicContext.builder()
                            .agentContext(agentContext)
                            .build()
            );
            ledgerFactService.recordRunFinished(agentContext, "COMPLETED", result, null, null);
            if (agentContext.getResultWriter() != null && agentContext.getAttribute("react.workflow.result.written") == null) {
                agentContext.getResultWriter().write(summaryResult(agentContext, result, commandEntity.getSessionId()));
                agentContext.getResultWriter().write(AutoAgentExecuteResultEntity.createCompleteResult(commandEntity.getSessionId()));
            }
        } catch (Exception e) {
            ledgerFactService.recordRunFinished(agentContext, "FAILED", null, "react_workflow_execute_failed", e.getMessage());
            throw e;
        }
    }

    /**
     * 准备当前执行链所需的账本上下文。
     * 这里会初始化 sessionId、requestId、traceId、runId，并明确区分原始 task 与 memoryPrompt。
     */
    private void prepareLedgerContext(ExecuteCommandEntity commandEntity, AgentContext agentContext) {
        if (agentContext == null) {
            return;
        }
        agentContext.setSessionId(commandEntity.getSessionId());
        if (agentContext.getRequestId() == null || agentContext.getRequestId().isBlank()) {
            agentContext.setRequestId(UUID.randomUUID().toString());
        }
        if (agentContext.getTraceId() == null || agentContext.getTraceId().isBlank()) {
            agentContext.setTraceId(agentContext.getRequestId());
        }
        if (agentContext.getAttribute("runId") == null) {
            agentContext.setAttribute("runId", UUID.randomUUID().toString());
        }
        agentContext.setAttribute("agentId", commandEntity.getAiAgentId());
        agentContext.setQuery(commandEntity.getMessage());
        agentContext.setTask(commandEntity.getMessage());
        agentContext.setMemoryPrompt("");
    }

    private AutoAgentExecuteResultEntity summaryResult(AgentContext context, String summary, String sessionId) {
        ArtifactSelectionResult selection = context.getAttribute(SummaryAgent.FINAL_ARTIFACT_SELECTION_KEY);
        return AutoAgentExecuteResultEntity.createSummaryResult(summary, sessionId, selection);
    }
}
