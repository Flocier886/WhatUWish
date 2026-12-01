package com.flocier.application.agent.execute.react;

import com.flocier.application.agent.execute.AgentExecuteCommand;
import com.flocier.application.agent.execute.IExecuteStrategy;
import com.flocier.application.agent.execute.cancel.RunCancellationHandle;
import com.flocier.application.agent.execute.cancel.RunCancellationRegistry;
import com.flocier.application.agent.runtimeevent.live.RuntimeEventScope;
import com.flocier.application.agent.stream.AgentSessionPrinter;
import com.flocier.application.agent.stream.AgentSessionStream;
import com.flocier.application.agent.stream.RuntimeEventStatusPrinter;
import com.flocier.application.agent.stream.StreamAgentResultWriter;
import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerStats;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.RunCancelledException;
import com.flocier.domain.agent.runtime.printer.Printer;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.UUID;
import java.util.List;

@Slf4j
@Service("reactAgentExecuteStrategy")
public class ReactAgentExecuteStrategy implements IExecuteStrategy {

    @Resource
    private ReactAgentWorkflowExecuteStrategy reactAgentWorkflowExecuteStrategy;
    @Resource
    private RuntimeEventPublisher runtimeEventPublisher;
    @Resource
    private RunCancellationRegistry runCancellationRegistry;
    @Resource
    private IRunLedgerRepository runLedgerRepository;

    @Override
    public void execute(AgentExecuteCommand request, AgentSessionStream stream) throws Exception {
        String requestId = request.getRequestId() == null || request.getRequestId().isBlank() ? UUID.randomUUID().toString() : request.getRequestId();
        String runId = request.getRunId() == null || request.getRunId().isBlank() ? UUID.randomUUID().toString() : request.getRunId();
        Printer printer = new RuntimeEventStatusPrinter(new AgentSessionPrinter(stream),
                runtimeEventPublisher, new RuntimeEventScope(request.getSessionId(), runId, requestId, request.getAiAgentId()));
        AgentContext agentContext = AgentContext.builder()
                .requestId(requestId)
                .userId(request.getUserId())
                .sessionId(request.getSessionId())
                .traceId(requestId)
                .query(request.getMessage())
                .task(request.getMessage())
                .maxStep(request.getMaxStep())
                .printer(printer)
                .resultWriter(new StreamAgentResultWriter(stream))
                .build();
        agentContext.setAttribute("runId", runId);
        agentContext.setAttribute("agentId", request.getAiAgentId());
        if (request.getResumeControlId() != null) agentContext.setAttribute("desktopControl.resumeId", request.getResumeControlId());
        if (request.getResumeUserInputId() != null) agentContext.setAttribute("userInput.resumeId", request.getResumeUserInputId());
        if (request.getSelectedFiles() != null && !request.getSelectedFiles().isEmpty()) {
            agentContext.setAttribute("conversation.selectedFiles", List.copyOf(request.getSelectedFiles()));
        }
        log.info("react execute start, agentId={}, sessionId={}, runId={}, requestId={}, traceId={}, maxStep={}",
                request.getAiAgentId(),
                request.getSessionId(),
                runId,
                requestId,
                requestId,
                request.getMaxStep());

        ExecuteCommandEntity commandEntity = ExecuteCommandEntity.builder()
                .aiAgentId(request.getAiAgentId())
                .message(request.getMessage())
                .sessionId(request.getSessionId())
                .maxStep(request.getMaxStep())
                .build();
        // 注册与执行同生命周期：API 只对仍在本进程内运行的 Run 受理停止。
        RunCancellationHandle cancellationHandle = runCancellationRegistry.register(runId);
        agentContext.setCancellationToken(cancellationHandle);
        Throwable failure = null;
        try {
            // Run 生命周期由 domain workflow 统一记录，application 入口只负责上下文适配与异常透传。
            reactAgentWorkflowExecuteStrategy.execute(commandEntity, agentContext);
            log.info("react execute finished, agentId={}, sessionId={}, runId={}, requestId={}, status=COMPLETED, resultPreview={}",
                    request.getAiAgentId(),
                    request.getSessionId(),
                    runId,
                    requestId,
                    preview(agentContext.getResult()));
        } catch (Exception e) {
            failure = e;
            if (e instanceof RunCancelledException) {
                log.info("react execute cancelled, agentId={}, sessionId={}, runId={}, requestId={}",
                        request.getAiAgentId(), request.getSessionId(), runId, requestId);
            } else {
                log.error("react execute failed, agentId={}, sessionId={}, runId={}, requestId={}, error={}",
                        request.getAiAgentId(),
                        request.getSessionId(),
                        runId,
                        requestId,
                        e.getMessage(),
                        e);
            }
            throw e;
        } finally {
            runCancellationRegistry.acknowledgeTerminal(runId, resolveTerminalStatus(runId, failure));
            runCancellationRegistry.remove(runId);
        }
    }

    /** 以已落账终态为准；账本尚未回写时按异常类型兜底，保证句柄一定收敛。 */
    private String resolveTerminalStatus(String runId, Throwable failure) {
        String ledgerStatus = runLedgerRepository.findByRunId(runId)
                .map(RunLedgerEntity::getStatus)
                .orElse(null);
        if ("WAITING_USER_INPUT".equalsIgnoreCase(ledgerStatus) || RunLedgerStats.isTerminalStatus(ledgerStatus)) {
            return ledgerStatus;
        }
        return failure instanceof RunCancelledException ? "CANCELLED" : "FAILED";
    }

    private String preview(String text) {
        if (text == null) {
            return "";
        }
        String normalized = text.replace('\n', ' ').replace('\r', ' ').trim();
        return normalized.length() <= 200 ? normalized : normalized.substring(0, 200) + "...";
    }
}
