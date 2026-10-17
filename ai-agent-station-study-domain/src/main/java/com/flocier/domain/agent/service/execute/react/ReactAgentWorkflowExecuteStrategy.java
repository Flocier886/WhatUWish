package com.flocier.domain.agent.service.execute.react;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.flocier.domain.agent.model.entity.AutoAgentExecuteResultEntity;
import com.flocier.domain.agent.model.entity.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.summary.SummaryAgent;
import com.flocier.domain.agent.runtime.artifact.ArtifactSelectionResult;
import com.flocier.domain.agent.runtime.memory.MemoryFacade;
import com.flocier.domain.agent.runtime.memory.SessionWorkingMemoryRepository;
import com.flocier.domain.agent.runtime.llm.message.LlmMessage;
import com.flocier.domain.agent.runtime.llm.message.LlmMessageRole;
import com.flocier.domain.agent.service.execute.react.step.factory.DefaultReactWorkflowStrategyFactory;
import com.flocier.domain.ledger.service.LedgerFactService;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.UUID;
import java.util.List;
import org.springframework.util.StringUtils;
import org.springframework.beans.factory.annotation.Value;

@Slf4j
@Service
public class ReactAgentWorkflowExecuteStrategy {

    @Resource
    private DefaultReactWorkflowStrategyFactory defaultReactWorkflowStrategyFactory;
    @Resource
    private LedgerFactService ledgerFactService;
    @Resource
    private MemoryFacade memoryFacade;
    @Resource
    private SessionWorkingMemoryRepository workingMemoryRepository;
    @Value("${memory.working.enabled:true}")
    private boolean workingMemoryEnabled;

    public void execute(ExecuteCommandEntity commandEntity, AgentContext agentContext) throws Exception {
        prepareLedgerContext(commandEntity, agentContext);
        ledgerFactService.recordRunStarted(agentContext, commandEntity.getAiAgentId(), "react_workflow");
        StrategyHandler<ExecuteCommandEntity, DefaultReactWorkflowStrategyFactory.DynamicContext, String> handler =
                defaultReactWorkflowStrategyFactory.workflowStrategyHandler();
        try {
            // 新会话读 READY 原生消息；尚无投影时把有预算的 Ledger 历史带入首轮。
            List<LlmMessage> working = List.of();
            if (workingMemoryEnabled) {
                try {
                    working = workingMemoryRepository.loadReadyMessages(commandEntity.getSessionId(), agentContext.getRequestId());
                } catch (Exception e) {
                    log.warn("load working memory failed, sessionId={}", commandEntity.getSessionId(), e);
                }
            }
            if (working.isEmpty()) {
                String history = memoryFacade.buildMemoryPrompt(commandEntity.getSessionId(),
                        (String) agentContext.getAttribute("runId"), agentContext.getRequestId());
                if (StringUtils.hasText(history)) {
                    working = List.of(LlmMessage.builder().role(LlmMessageRole.USER)
                            .content("以下是旧会话的 Ledger 历史记录，仅供参考：\n" + history).build());
                    agentContext.setAttribute("workingMemory.ledgerBootstrap", Boolean.TRUE);
                }
            }
            agentContext.setTask(commandEntity.getMessage());
            agentContext.setMemoryPrompt("");
            agentContext.setWorkingMemoryMessages(working);

            String result = handler.apply(
                    commandEntity,
                    DefaultReactWorkflowStrategyFactory.DynamicContext.builder()
                            .agentContext(agentContext)
                            .build()
            );
            ledgerFactService.recordRunFinished(agentContext, "COMPLETED", result, null, null);
            // 只在整条工作流成功后保存主 ReAct 后缀，不把 SummaryAgent 终答写成第二条记忆。
            if (workingMemoryEnabled && agentContext.getReactMemorySnapshot() != null
                    && !"max_step_reached".equals(agentContext.getFinishReason())
                    && hasReactFinalAnswer(agentContext)) {
                int start = Math.max(0, Math.min(agentContext.getWorkingMemoryPreloadSize() == null
                        ? 0 : agentContext.getWorkingMemoryPreloadSize(), agentContext.getReactMemorySnapshot().size()));
                List<LlmMessage> delta = agentContext.getReactMemorySnapshot().subList(start,
                        agentContext.getReactMemorySnapshot().size());
                try {
                    workingMemoryRepository.persistTurn(commandEntity.getSessionId(), agentContext.getRequestId(),
                            (String) agentContext.getAttribute("runId"), delta);
                } catch (Exception e) {
                    log.warn("persist working memory failed, sessionId={}", commandEntity.getSessionId(), e);
                }
            }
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

    /** 步数耗尽或仍等待工具结果的尾消息不算成功的 ReAct 终答。 */
    private boolean hasReactFinalAnswer(AgentContext context) {
        List<LlmMessage> snapshot = context.getReactMemorySnapshot();
        if (snapshot == null || snapshot.isEmpty()) return false;
        LlmMessage last = snapshot.get(snapshot.size() - 1);
        return last.getRole() == LlmMessageRole.ASSISTANT && StringUtils.hasText(last.getContent())
                && (last.getToolCalls() == null || last.getToolCalls().isEmpty());
    }
}
