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
    @Resource
    private com.flocier.domain.agent.runtime.memory.review.BackgroundSkillReviewService skillReviewService;
    @Value("${memory.working.enabled:true}")
    private boolean workingMemoryEnabled;

    public void execute(ExecuteCommandEntity commandEntity, AgentContext agentContext) throws Exception {
        prepareLedgerContext(commandEntity, agentContext);
        if (workingMemoryEnabled && workingMemoryRepository.hasRequest(agentContext.getRequestId())) {
            throw new IllegalStateException("working memory request already exists: " + agentContext.getRequestId());
        }
        ledgerFactService.recordRunStarted(agentContext, commandEntity.getAiAgentId(), "react_workflow");
        StrategyHandler<ExecuteCommandEntity, DefaultReactWorkflowStrategyFactory.DynamicContext, String> handler =
                defaultReactWorkflowStrategyFactory.workflowStrategyHandler();
        try {
            // 新会话读 READY 原生消息；尚无投影时把有预算的 Ledger 历史带入首轮。
            List<LlmMessage> working = List.of();
            if (workingMemoryEnabled) {
                working = workingMemoryRepository.loadReadyMessages(commandEntity.getSessionId(), agentContext.getRequestId());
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
            // 新消息已逐条写入；整条工作流成功时只确认当前活动段。
            if (workingMemoryEnabled && agentContext.getReactMemorySnapshot() != null
                    && !"max_step_reached".equals(agentContext.getFinishReason())
                    && hasReactFinalAnswer(agentContext)) {
                String segmentId = agentContext.getAttribute("workingMemory.segmentId");
                if (StringUtils.hasText(segmentId)) workingMemoryRepository.completeSegment(segmentId);
            }
            ledgerFactService.recordRunFinished(agentContext, "COMPLETED", result, null, null);
            if (agentContext.getPrinter() != null) agentContext.getPrinter().send("result", result);
            if (agentContext.getPrinter() != null) agentContext.getPrinter().send("complete", agentContext.getFinishReason());
            if (agentContext.getResultWriter() != null) {
                agentContext.getResultWriter().write(summaryResult(agentContext, result, commandEntity.getSessionId()));
                agentContext.getResultWriter().write(AutoAgentExecuteResultEntity.createCompleteResult(commandEntity.getSessionId()));
            }
            // 交付完成才尝试后台复盘；调度失败不得进入主流程 FAILED 分支。
            try {
                if (skillReviewService != null) skillReviewService.maybeScheduleAfterSuccess(agentContext);
            } catch (Exception reviewError) {
                log.warn("Skill 复盘调度失败，主结果已成功交付", reviewError);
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
