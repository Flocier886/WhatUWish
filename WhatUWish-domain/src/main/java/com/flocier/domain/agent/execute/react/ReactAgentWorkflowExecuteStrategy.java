package com.flocier.domain.agent.execute.react;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.flocier.domain.agent.execute.model.ReactExecuteResultEntity;
import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.RunCancellationGuard;
import com.flocier.domain.agent.runtime.agent.RunCancelledException;
import com.flocier.domain.agent.runtime.agent.react.RawToolCallMarkerSanitizer;
import com.flocier.domain.agent.runtime.agent.react.ReactFinalAnswerResolver;
import com.flocier.domain.agent.runtime.artifact.selection.ArtifactSelectionResult;
import com.flocier.domain.agent.runtime.memory.MemoryFacade;
import com.flocier.domain.agent.file.ConversationFileRecord;
import com.flocier.domain.agent.file.ConversationRunInputRecorder;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import com.flocier.domain.agent.runtime.memory.working.SessionWorkingMemoryRepository;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRecord;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRepository;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRequiredException;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlStatuses;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopSessionPort;
import com.flocier.domain.agent.runtime.event.DesktopControlPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.llm.LlmCallException;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.LlmTimeoutException;
import com.flocier.domain.agent.runtime.userinput.UserInputOptions;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRepository;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestStatuses;
import com.flocier.domain.agent.runtime.userinput.UserInputRequiredException;
import com.flocier.domain.agent.execute.react.step.factory.DefaultReactWorkflowStrategyFactory;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.util.UUID;
import java.util.List;
import java.time.Instant;
import org.springframework.util.StringUtils;
import org.springframework.beans.factory.annotation.Value;

@Slf4j
@Service
public class ReactAgentWorkflowExecuteStrategy {

    /** 步数预算耗尽的稳定错误码；终态使用 RUN_FAILED，不新增 Event 信封字段。 */
    public static final String MAX_STEPS_REACHED = "MAX_STEPS_REACHED";

    @Resource
    private DefaultReactWorkflowStrategyFactory defaultReactWorkflowStrategyFactory;
    @Resource
    private LedgerFactService ledgerFactService;
    @Resource
    private MemoryFacade memoryFacade;
    @Resource
    private SessionWorkingMemoryRepository workingMemoryRepository;
    @Resource
    private DesktopControlRepository desktopControlRepository;
    @Resource
    private UserInputRequestRepository userInputRequestRepository;
    @Resource
    private DesktopSessionPort desktopSessionPort;
    @Resource
    private RuntimeEventPublisher runtimeEventPublisher;
    @Resource
    private ConversationRunInputRecorder conversationRunInputRecorder;
    @Resource
    private RunWorkspaceService runWorkspaceService;
    @Resource
    private ReactFinalAnswerResolver reactFinalAnswerResolver;
    @Resource
    private com.flocier.domain.agent.runtime.skill.review.BackgroundSkillReviewService skillReviewService;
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
            List<ConversationFileRecord> selectedFiles = agentContext.getAttribute("conversation.selectedFiles");
            // 文件先物化且校验成功，再写入本轮 input 事实；模型看到的路径必须真实可读。
            List<RunWorkspaceService.MaterializedFile> workspaceFiles = runWorkspaceService.prepare(agentContext, selectedFiles);
            if (selectedFiles != null && !selectedFiles.isEmpty()) {
                conversationRunInputRecorder.record(agentContext, selectedFiles);
            }
            // 新会话读 READY 原生消息；尚无投影时把有预算的 Ledger 历史带入首轮。
            List<LlmMessage> working = List.of();
            if (workingMemoryEnabled) {
                working = workingMemoryRepository.loadReadyMessages(commandEntity.getSessionId(), agentContext.getRequestId());
            }
            String resumeControlId = agentContext.getAttribute("desktopControl.resumeId");
            if (StringUtils.hasText(resumeControlId)) {
                DesktopControlRecord resumed = desktopControlRepository.findByControlId(resumeControlId)
                        .orElseThrow(() -> new IllegalStateException("续跑接管记录不存在"));
                if (!commandEntity.getSessionId().equals(resumed.getSessionId()))
                    throw new IllegalStateException("续跑会话不匹配");
                boolean paired = false;
                List<LlmMessage> restored = new java.util.ArrayList<>(working);
                for (int i = restored.size() - 1; i >= 0; i--) {
                    LlmMessage message = restored.get(i);
                    if (message.getRole() == LlmMessageRole.TOOL
                            && resumed.getToolCallId().equals(message.getToolCallId())) {
                        restored.set(i, LlmMessage.builder().role(LlmMessageRole.TOOL)
                                .toolCallId(message.getToolCallId())
                                .content("用户已完成桌面操作。reason=" + resumed.getReason()
                                        + " controlId=" + resumed.getControlId()
                                        + "。请检查操作结果并继续原任务。")
                                .build());
                        paired = true;
                        break;
                    }
                }
                if (!paired) throw new IllegalStateException("续跑缺少已配对的桌面工具观察");
                working = restored;
            }
            // HITL 续跑：把 ask_user 的 TOOL 观察替换为“用户答了什么”，模型据此继续原任务。
            String resumeUserInputId = agentContext.getAttribute("userInput.resumeId");
            if (StringUtils.hasText(resumeUserInputId)) {
                UserInputRequestRecord resumed = userInputRequestRepository.findByRequestId(resumeUserInputId)
                        .orElseThrow(() -> new IllegalStateException(
                                "续跑提问记录不存在, requestId=" + resumeUserInputId));
                if (!commandEntity.getSessionId().equals(resumed.getSessionId()))
                    throw new IllegalStateException("续跑会话不匹配");
                if (!UserInputRequestStatuses.ANSWERED.equals(resumed.getStatus()))
                    throw new IllegalStateException("续跑提问记录状态不可续跑, requestId=" + resumeUserInputId
                            + ", status=" + resumed.getStatus());
                String answer = UserInputOptions.answerDisplay(resumed);
                if (!StringUtils.hasText(answer))
                    throw new IllegalStateException("续跑缺少用户回答内容, requestId=" + resumeUserInputId);
                boolean paired = false;
                List<LlmMessage> restored = new java.util.ArrayList<>(working);
                for (int i = restored.size() - 1; i >= 0; i--) {
                    LlmMessage message = restored.get(i);
                    if (message.getRole() == LlmMessageRole.TOOL
                            && resumed.getToolCallId() != null
                            && resumed.getToolCallId().equals(message.getToolCallId())) {
                        restored.set(i, LlmMessage.builder().role(LlmMessageRole.TOOL)
                                .toolCallId(message.getToolCallId())
                                .content("用户已回答：" + answer + "。请据此继续原任务，不要重复已完成步骤。")
                                .build());
                        paired = true;
                        break;
                    }
                }
                if (!paired) throw new IllegalStateException("续跑缺少已配对的用户提问观察, requestId="
                        + resumeUserInputId + ", runId=" + resumed.getRunId());
                working = restored;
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
            agentContext.setTask(withFileManifest(commandEntity.getMessage(), workspaceFiles,
                    runWorkspaceService.hasFiles(agentContext)));
            agentContext.setMemoryPrompt("");
            agentContext.setWorkingMemoryMessages(working);

            String result = handler.apply(
                    commandEntity,
                    DefaultReactWorkflowStrategyFactory.DynamicContext.builder()
                            .agentContext(agentContext)
                            .build()
            );
            // 终答/部分结果进入 summary、SSE 与 ledger 前统一清洗原始工具调用协议标记；
            // live 与 replay 都读取这里落账本的同一份摘要。
            result = RawToolCallMarkerSanitizer.sanitize(result);
            agentContext.setResult(result);
            // 停止信号可能在最后一轮工具后到达；终态必须收敛为 CANCELLED，不能发送成功完成。
            RunCancellationGuard.throwIfCancelled(agentContext);
            if ("max_step_reached".equals(agentContext.getFinishReason())) {
                recordMaxStepsFailure(agentContext, result, commandEntity);
                return;
            }
            // 新消息已逐条写入；整条工作流成功时只确认当前活动段。
            if (workingMemoryEnabled && agentContext.getReactMemorySnapshot() != null
                    && !"max_step_reached".equals(agentContext.getFinishReason())
                    && hasReactFinalAnswer(agentContext)) {
                String segmentId = agentContext.getAttribute("workingMemory.segmentId");
                if (StringUtils.hasText(segmentId)) workingMemoryRepository.completeSegment(segmentId);
            }
            // 只把 ReAct 终答已确定的交付选择投影成属性，供 RunCompletedPayload 使用；不改变执行流程。
            projectPrimaryArtifact(agentContext);
            ledgerFactService.recordRunFinished(agentContext, "COMPLETED", result, null, null);
            if (agentContext.getPrinter() != null) agentContext.getPrinter().send("result", result);
            if (agentContext.getPrinter() != null) agentContext.getPrinter().send("complete", agentContext.getFinishReason());
            if (agentContext.getResultWriter() != null) {
                agentContext.getResultWriter().write(summaryResult(agentContext, result, commandEntity.getSessionId()));
                agentContext.getResultWriter().write(ReactExecuteResultEntity.createCompleteResult(commandEntity.getSessionId()));
            }
            // 交付完成才尝试后台复盘；调度失败不得进入主流程 FAILED 分支。
            try {
                if (skillReviewService != null) skillReviewService.maybeScheduleAfterSuccess(agentContext);
            } catch (Exception reviewError) {
                log.warn("Skill 复盘调度失败，主结果已成功交付", reviewError);
            }
        } catch (RunCancelledException cancelled) {
            // 与 WAITING 一致：保留已完成的工作记忆段，只补配对用的取消观察已在 ReActAgent 完成。
            if (workingMemoryEnabled) {
                String segmentId = agentContext.getAttribute("workingMemory.segmentId");
                if (StringUtils.hasText(segmentId)) {
                    try {
                        workingMemoryRepository.completeSegment(segmentId);
                    } catch (RuntimeException memoryFailure) {
                        log.warn("取消时工作记忆段收尾失败, runId={}", agentContext.getAttribute("runId"), memoryFailure);
                    }
                }
            }
            ledgerFactService.recordRunFinished(agentContext, "CANCELLED",
                    cancelledSummary(agentContext), "RUN_CANCELLED", "用户已停止运行");
            throw cancelled;
        } catch (DesktopControlRequiredException waiting) {
            DesktopControlRecord record = new DesktopControlRecord();
            record.setControlId("dc_" + UUID.randomUUID().toString().replace("-", ""));
            record.setSessionId(agentContext.getSessionId());
            record.setUserId(agentContext.getUserId());
            record.setOwnerKey("code:" + agentContext.getSessionId());
            record.setSourceRunId(agentContext.getAttribute("runId"));
            record.setSourceRequestId(agentContext.getRequestId());
            record.setToolInvocationId(agentContext.getAttribute("desktopControl.toolInvocationId"));
            record.setToolCallId(waiting.getToolCallId());
            record.setReason(waiting.getReason());
            record.setStreamUrl(waiting.getStreamUrl());
            record.setHoldUntil(waiting.getHoldUntil());
            record.setStatus(DesktopControlStatuses.PENDING);
            record.setAgentId(commandEntity.getAiAgentId());
            record.setMaxStep(commandEntity.getMaxStep());
            try {
                desktopControlRepository.insert(record);
                if (workingMemoryEnabled) {
                    String segmentId = agentContext.getAttribute("workingMemory.segmentId");
                    if (StringUtils.hasText(segmentId)) workingMemoryRepository.completeSegment(segmentId);
                }
                runtimeEventPublisher.publish(new RuntimeEventDraft(RuntimeEventType.DESKTOP_CONTROL,
                        Instant.now(), record.getSessionId(), record.getSourceRunId(),
                        record.getSourceRequestId(), record.getAgentId(), DesktopControlPayload.from(record)));
                ledgerFactService.recordRunFinished(agentContext, "WAITING_USER_INPUT", null, null, null);
            } catch (RuntimeException failure) {
                try { desktopControlRepository.markFailed(record.getControlId()); }
                catch (RuntimeException statusFailure) { log.warn("桌面接管标记失败, controlId={}", record.getControlId(), statusFailure); }
                try { desktopSessionPort.close(record.getSourceRequestId(), record.getSessionId(), record.getOwnerKey()); }
                catch (RuntimeException cleanup) { log.warn("桌面 hold 释放失败, controlId={}", record.getControlId(), cleanup); }
                throw failure;
            }
        } catch (UserInputRequiredException waiting) {
            // 提问记录已由 ask_user 写入 PENDING；这里只把 Run 收敛为暂停终态，
            // 事件 payload 由 RuntimeEventMapper 按 runId 读取问题快照。
            if (workingMemoryEnabled) {
                String segmentId = agentContext.getAttribute("workingMemory.segmentId");
                if (StringUtils.hasText(segmentId)) {
                    try {
                        workingMemoryRepository.completeSegment(segmentId);
                    } catch (RuntimeException memoryFailure) {
                        log.warn("等待用户回答时工作记忆段收尾失败, runId={}", agentContext.getAttribute("runId"), memoryFailure);
                    }
                }
            }
            ledgerFactService.recordRunFinished(agentContext, "WAITING_USER_INPUT", null, null, null);
        } catch (LlmTimeoutException timeout) {
            ledgerFactService.recordRunFinished(agentContext, "FAILED", null,
                    LlmTimeoutException.ERROR_CODE, timeout.getMessage());
            throw timeout;
        } catch (LlmCallException llmFailure) {
            // 只落稳定错误码与已净化的中文文案；不写 provider 原文或堆栈。
            ledgerFactService.recordRunFinished(agentContext, "FAILED", null,
                    llmFailure.getErrorCode(), llmFailure.getUserMessage());
            throw llmFailure;
        } catch (Exception e) {
            ledgerFactService.recordRunFinished(agentContext, "FAILED", null, "react_workflow_execute_failed", e.getMessage());
            throw e;
        } finally {
            try { runWorkspaceService.finish(agentContext); }
            catch (Exception cleanup) { log.warn("Run 工作区清理失败, runId={}", agentContext.getAttribute("runId"), cleanup); }
        }
    }

    /**
     * 步数预算耗尽：Run 不是成功终态，但保留已完成的工具结果、产物和工作记忆。
     * 只发送部分结果，不发送 complete，也不写 complete 结果。
     */
    private void recordMaxStepsFailure(AgentContext context, String partialResult,
                                       ExecuteCommandEntity commandEntity) {
        Integer configuredMaxStep = context.getMaxStep() == null
                ? commandEntity.getMaxStep()
                : context.getMaxStep();
        int maxStep = configuredMaxStep == null ? 0 : configuredMaxStep;
        String cleanedPartialResult = RawToolCallMarkerSanitizer.sanitize(partialResult);
        String summary = StringUtils.hasText(cleanedPartialResult)
                ? cleanedPartialResult
                : "运行在完成前达到步数上限；已完成 "
                + completedToolCount(context) + " 个工具调用，已产生的文件与产物保留。";
        context.setResult(summary);
        String message = maxStep > 0
                ? "已达到本次运行步数上限（" + maxStep + " 步），任务尚未完成。已完成的结果已保留；发送“继续”可接着做。"
                : "已达到本次运行步数上限，任务尚未完成。已完成的结果已保留；发送“继续”可接着做。";
        ledgerFactService.recordRunFinished(context, "FAILED", summary, MAX_STEPS_REACHED, message);
        log.warn("react run reached max steps, runId={}, requestId={}, maxStep={}, summaryLength={}",
                context.getAttribute("runId"), context.getRequestId(), maxStep, summary.length());
        if (context.getPrinter() != null) {
            context.getPrinter().send("result", summary);
        }
        if (context.getResultWriter() != null) {
            context.getResultWriter().write(summaryResult(context, summary, commandEntity.getSessionId()));
        }
    }

    private int completedToolCount(AgentContext context) {
        int completed = 0;
        List<LlmMessage> snapshot = context.getMemory();
        if (snapshot == null) return 0;
        for (LlmMessage message : snapshot) {
            if (message != null && message.getRole() == LlmMessageRole.TOOL
                    && StringUtils.hasText(message.getContent())
                    && !message.getContent().trim().startsWith("已取消")) {
                completed++;
            }
        }
        return completed;
    }

    /** 取消摘要是可读事实，不携带异常或堆栈；只统计真正执行过的工具观察。 */
    private String cancelledSummary(AgentContext context) {
        int completedTools = 0;
        // 取消异常会在 ReAct 结束前抛出，reactMemorySnapshot 尚未冻结，必须以实时消息为准。
        List<LlmMessage> snapshot = context == null ? null : context.getMemory();
        if (snapshot != null) {
            for (LlmMessage message : snapshot) {
                if (message == null || message.getRole() != LlmMessageRole.TOOL) continue;
                String content = message.getContent();
                if (StringUtils.hasText(content) && !content.trim().startsWith("已取消")) completedTools++;
            }
        }
        return "运行已由用户停止，已完成 " + completedTools + " 个工具调用；已产生的文件与产物保留。";
    }

    /** 把已物化文件的安全清单加入本轮用户消息，不把 locator 或宿主绝对路径交给模型。 */
    private String withFileManifest(String task, List<RunWorkspaceService.MaterializedFile> files, boolean hasWorkspaceFiles) {
        if ((files == null || files.isEmpty()) && !hasWorkspaceFiles) return task;
        if (files == null || files.isEmpty()) return task + "\n\n会话工作区保留了先前的文件；如需继续使用，请先调用 workspace_list 定位。";
        // 沿用 master 的 user_uploaded_files 围栏语义；文件只在本轮用户消息中列出。
        StringBuilder manifest = new StringBuilder(task).append("\n\n<user_uploaded_files>\n")
                .append("本轮明确引用的文件如下（已物化到会话工作区；此前的工作文件可用 workspace_list 查找）：\n");
        for (RunWorkspaceService.MaterializedFile file : files) {
            manifest.append("- fileId=").append(file.fileId())
                    .append("; name=").append(com.alibaba.fastjson.JSON.toJSONString(file.name()))
                    .append("; mime=").append(file.mimeType())
                    .append("; bytes=").append(file.size())
                    .append("; path=").append(file.path()).append('\n');
        }
        return manifest.append("</user_uploaded_files>").toString();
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

    /**
     * 把 ReAct 终答的交付选择投影成 Run 级主交付属性。
     * 显式选择非首个产物时，属性取所选首项，而非交付序列中 artifactId 最小的项。
     */
    public static void projectPrimaryArtifact(AgentContext context) {
        if (context == null) return;
        ArtifactSelectionResult delivered = context.getAttribute(ReactFinalAnswerResolver.FINAL_ARTIFACT_SELECTION_KEY);
        context.setAttribute(LedgerFactService.PRIMARY_ARTIFACT_ID_ATTRIBUTE,
                delivered == null ? null : delivered.primaryArtifactId());
    }

    private ReactExecuteResultEntity summaryResult(AgentContext context, String summary, String sessionId) {
        ArtifactSelectionResult selection = context.getAttribute(ReactFinalAnswerResolver.FINAL_ARTIFACT_SELECTION_KEY);
        return ReactExecuteResultEntity.createSummaryResult(summary, sessionId, selection);
    }

    /** 步数耗尽或仍等待工具结果的尾消息不算成功的 ReAct 终答。 */
    private boolean hasReactFinalAnswer(AgentContext context) {
        return reactFinalAnswerResolver.resolve(context) != null;
    }
}
