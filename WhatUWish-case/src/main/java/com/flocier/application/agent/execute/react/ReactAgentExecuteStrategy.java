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
import com.flocier.domain.agent.runtime.agent.inject.RunInjectRegistry;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.config.StepBudgetPolicy;
import com.flocier.domain.agent.runtime.config.StepBudgetTier;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRecord;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRepository;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRepository;
import com.flocier.domain.agent.runtime.printer.Printer;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.UUID;
import java.util.List;
import java.util.Optional;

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
    @Resource
    private ReactorConfig reactorConfig;
    @Resource
    private DesktopControlRepository desktopControlRepository;
    @Resource
    private UserInputRequestRepository userInputRequestRepository;
    @Resource
    private RunInjectRegistry runInjectRegistry;

    @Override
    public void execute(AgentExecuteCommand request, AgentSessionStream stream) throws Exception {
        String requestId = request.getRequestId() == null || request.getRequestId().isBlank() ? UUID.randomUUID().toString() : request.getRequestId();
        String runId = request.getRunId() == null || request.getRunId().isBlank() ? UUID.randomUUID().toString() : request.getRunId();
        // D-026：有效预算只在 Run 创建时解析一次；执行、终态文案与续跑共用这个值。
        int effectiveMaxStep = resolveEffectiveMaxStep(request, runId);
        Printer printer = new RuntimeEventStatusPrinter(new AgentSessionPrinter(stream),
                runtimeEventPublisher, new RuntimeEventScope(request.getSessionId(), runId, requestId, request.getAiAgentId()));
        AgentContext agentContext = AgentContext.builder()
                .requestId(requestId)
                .userId(request.getUserId())
                .sessionId(request.getSessionId())
                .traceId(requestId)
                .query(request.getMessage())
                .task(request.getMessage())
                .maxStep(effectiveMaxStep)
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
                effectiveMaxStep);

        ExecuteCommandEntity commandEntity = ExecuteCommandEntity.builder()
                .aiAgentId(request.getAiAgentId())
                .message(request.getMessage())
                .sessionId(request.getSessionId())
                .maxStep(effectiveMaxStep)
                .build();
        // 注册与执行同生命周期：API 只对仍在本进程内运行的 Run 受理停止。
        RunCancellationHandle cancellationHandle = runCancellationRegistry.register(runId);
        agentContext.setCancellationToken(cancellationHandle);
        Throwable failure = null;
        try {
            // Run 生命周期由 domain workflow 统一记录，application 入口只负责上下文适配与异常透传。
            reactAgentWorkflowExecuteStrategy.execute(commandEntity, agentContext);
            String result = agentContext.getResult();
            log.info("react execute finished, agentId={}, sessionId={}, runId={}, requestId={}, status=COMPLETED, resultLength={}",
                    request.getAiAgentId(),
                    request.getSessionId(),
                    runId,
                    requestId,
                    result == null ? 0 : result.length());
        } catch (Exception e) {
            failure = e;
            if (e instanceof RunCancelledException) {
                log.info("react execute cancelled, agentId={}, sessionId={}, runId={}, requestId={}",
                        request.getAiAgentId(), request.getSessionId(), runId, requestId);
            } else {
                log.error("react execute failed, agentId={}, sessionId={}, runId={}, requestId={}, errorType={}",
                        request.getAiAgentId(),
                        request.getSessionId(),
                        runId,
                        requestId,
                        e.getClass().getSimpleName());
            }
            throw e;
        } finally {
            runCancellationRegistry.acknowledgeTerminal(runId, resolveTerminalStatus(runId, failure));
            runCancellationRegistry.remove(runId);
            // 与取消句柄同生命周期释放待注入指导，进程内队列不得跨 Run 泄漏。
            runInjectRegistry.remove(runId);
        }
    }

    /**
     * D-026：预算由服务端唯一决定。
     * <p>新 Run 一律使用服务端配置；客户端 maxStep 只保留兼容并记录 warn。
     * 续跑优先恢复源 Run 创建时落库的预算，避免配置漂移改变同一条任务链。</p>
     */
    private int resolveEffectiveMaxStep(AgentExecuteCommand request, String runId) {
        Integer persisted = resolvePersistedResumeBudget(request);
        if (persisted != null) {
            log.info("step budget restored from run ledger, runId={}, effectiveMaxStep={}", runId, persisted);
            return persisted;
        }
        int configured = configuredMaxStep(request);
        boolean resume = request.getResumeControlId() != null || request.getResumeUserInputId() != null;
        if (resume) {
            log.info("step budget fallback to server config on resume, runId={}, effectiveMaxStep={}",
                    runId, configured);
            return configured;
        }
        if (request.getMaxStep() != null) {
            log.warn("client maxStep ignored, runId={}, ignoredMaxStep={}, effectiveMaxStep={}",
                    runId, request.getMaxStep(), configured);
        }
        return configured;
    }

    /**
     * 有效值只来自 ReactorConfig；按任务类型分层解析，未配置分层时继承基础预算。
     * 无效基础配置时用与 @Value 共用同一常量的默认值兜底。
     */
    private int configuredMaxStep(AgentExecuteCommand request) {
        Integer base = reactorConfig == null ? null : reactorConfig.getReactMaxSteps();
        if (base == null || base < 1) {
            log.warn("invalid reactor max-step config, fallback={}", ReactorConfig.DEFAULT_REACT_MAX_STEPS);
        }
        StepBudgetPolicy policy = reactorConfig == null
                ? StepBudgetPolicy.of(ReactorConfig.DEFAULT_REACT_MAX_STEPS, 0, 0, 0)
                : reactorConfig.stepBudgetPolicy();
        StepBudgetTier tier = StepBudgetTier.classify(request == null ? null : request.getMessage());
        return policy.resolve(tier);
    }

    /**
     * 续跑读取源 Run 的持久化预算：桌面接管取 sourceRunId，HITL 取原提问 runId。
     * 旧桌面记录没有 Run.ext 时退回接管记录上服务端写入的 maxStep。
     */
    private Integer resolvePersistedResumeBudget(AgentExecuteCommand request) {
        if (request.getResumeControlId() != null) {
            Optional<DesktopControlRecord> record = desktopControlRepository
                    .findByControlId(request.getResumeControlId());
            if (record.isEmpty()) {
                return null;
            }
            Integer fromRun = readPersistedMaxStep(record.get().getSourceRunId());
            return fromRun != null ? fromRun : positiveMaxStep(record.get().getMaxStep());
        }
        if (request.getResumeUserInputId() != null) {
            return userInputRequestRepository.findByRequestId(request.getResumeUserInputId())
                    .map(UserInputRequestRecord::getRunId)
                    .map(this::readPersistedMaxStep)
                    .orElse(null);
        }
        return null;
    }

    private Integer readPersistedMaxStep(String runId) {
        if (runId == null || runId.isBlank()) {
            return null;
        }
        return runLedgerRepository.findByRunId(runId)
                .map(RunLedgerEntity::getExt)
                .map(ext -> ext == null ? null : ext.get(RunLedgerEntity.EXT_MAX_STEP))
                .map(this::positiveMaxStep)
                .orElse(null);
    }

    private Integer positiveMaxStep(Object value) {
        if (value instanceof Number number) {
            int parsed = number.intValue();
            return parsed > 0 ? parsed : null;
        }
        if (value instanceof String text) {
            try {
                int parsed = Integer.parseInt(text.trim());
                return parsed > 0 ? parsed : null;
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return null;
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
}
