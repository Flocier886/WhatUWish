package com.flocier.domain.agent.runtime.agent.react;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.TypeReference;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.RuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.AbstractThinkActAgent;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.AgentRunMode;
import com.flocier.domain.agent.runtime.agent.RunCancellationGuard;
import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.agent.RunCancelledException;
import com.flocier.domain.agent.runtime.agent.inject.RunInjectRegistry;
import com.flocier.domain.agent.runtime.agent.react.plan.ReactThinkResult;
import com.flocier.domain.agent.runtime.agent.react.prompt.ReactPromptTemplateRenderer;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollectionFactory;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.PreparedToolExecution;
import com.flocier.domain.agent.runtime.agent.tool.ToolRunner;
import com.flocier.domain.agent.runtime.agent.tool.builtin.AskUserTool;
import com.flocier.domain.agent.runtime.agent.tool.builtin.MaterialTool;
import com.flocier.domain.agent.runtime.agent.tool.builtin.RequestDesktopControlTool;
import com.flocier.domain.agent.runtime.agent.tool.builtin.WorkspaceFileTool;
import com.flocier.domain.agent.runtime.agent.tool.rich.codeinterpreter.CodeInterpreterTool;
import com.flocier.domain.agent.runtime.userinput.UserInputRequestRecord;
import com.flocier.domain.agent.runtime.userinput.UserInputRequiredException;
import com.flocier.domain.agent.runtime.agent.tool.builtin.SkillViewTool;
import com.flocier.domain.agent.runtime.skill.SkillPromptIndexBuilder;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRequiredException;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopSessionPort;
import com.flocier.domain.agent.runtime.llm.LLM;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.domain.agent.runtime.memory.injection.SessionContextCompactionService;
import com.flocier.domain.agent.runtime.memory.working.SessionWorkingMemoryRepository;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.beans.factory.annotation.Value;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

@Slf4j
@Component
public class ReActAgent extends AbstractThinkActAgent {

    public static final String REACT_TRACE_KEY = "react.trace";
    public static final String REACT_RESULT_KEY = "react.result";
    public static final String REACT_LAST_PROMPT_KEY = "react.lastPrompt";
    public static final String REACT_SYSTEM_PROMPT_KEY = "react.systemPrompt";

    @Resource
    private LLM llm;
    @Resource
    private RuntimeDependencies runtimeDependencies;
    @Resource
    private ReactPromptTemplateRenderer promptTemplateRenderer;
    @Resource
    private ToolCollectionFactory toolCollectionFactory;
    @Resource
    private ToolRunner toolRunner;
    @Resource
    private ReActToolBatchExecutor toolBatchExecutor;
    @Resource
    private SessionContextCompactionService contextCompactionService;
    @Resource
    private SessionWorkingMemoryRepository workingMemoryRepository;
    @Resource
    private RunInjectRegistry runInjectRegistry;
    @Value("${memory.working.enabled:true}")
    private boolean workingMemoryEnabled;

    @Override
    protected void initialize(AgentContext context) {
        super.initialize(context);
        // 已提交投影直接预装；Ledger 冷启动过渡消息需要先写入当前增量段。
        if (context.getWorkingMemoryMessages() != null && !context.getWorkingMemoryMessages().isEmpty()) {
            context.getMemory().clear();
            if (Boolean.TRUE.equals(context.getAttribute("workingMemory.ledgerBootstrap"))) {
                for (LlmMessage message : context.getWorkingMemoryMessages()) appendPersisted(context, message);
            } else {
                context.getMemory().addAll(context.getWorkingMemoryMessages());
            }
        }
        context.setWorkingMemoryPreloadSize(Boolean.TRUE.equals(context.getAttribute("workingMemory.ledgerBootstrap"))
                ? 0 : context.getMemory().size());
        if (context.getMaxStep() == null) {
            context.setMaxStep(resolveReactorConfig().getReactMaxSteps());
        }
        context.setAttribute("reactModel", resolveReactorConfig().getReactModelName());
        if (context.getAttribute(ResearchDeliveryGate.STARTED_AT_ATTRIBUTE) == null) {
            context.setAttribute(ResearchDeliveryGate.STARTED_AT_ATTRIBUTE, System.currentTimeMillis());
        }
        if (!AgentRunMode.isReview(context)) {
            SourceBoundaryPolicy.evaluate(context);
        }
        if (context.getToolCollection() == null) {
            context.setToolCollection(toolCollectionFactory.create(context));
        }
        if (!AgentRunMode.isReview(context)) context.setAttribute(REACT_SYSTEM_PROMPT_KEY, buildSystemPrompt(context));
        String userTask = AgentRunMode.isReview(context) ? null : buildUserTaskMessage(context);
        if (StringUtils.hasText(userTask)) {
            appendPersisted(context, LlmMessage.builder().role(LlmMessageRole.USER).content(userTask).build());
        }
        context.setAttribute(REACT_TRACE_KEY, new ArrayList<String>());
        emit(context, "status", "react agent started");
    }

    @Override
    protected ReactThinkResult think(AgentContext context) {
        if (AgentRunMode.isReview(context)) context.getSkillReviewState().checkActive();
        RunCancellationGuard.throwIfCancelled(context);
        String prompt = context.getAttribute(REACT_SYSTEM_PROMPT_KEY);
        // 每次模型决策前同步压缩；只有数据库投影替换成功才调整本轮消息和增量基准。
        if (!AgentRunMode.isReview(context)) try {
            List<LlmMessage> compacted = contextCompactionService.applyIfNeeded(
                    context.getSessionId(), context.getRequestId(),
                    context.getAttribute("runId"), context.getAttribute("agentId"), prompt,
                    requiredToolCollection(context).describeTools()
                            + JSON.toJSONString(requiredToolCollection(context).exportToolDefinitions()),
                    new ArrayList<>(context.getMemory()));
            if (!compacted.equals(context.getMemory())) {
                context.getMemory().clear();
                context.getMemory().addAll(compacted);
                context.setWorkingMemoryMessages(new ArrayList<>(compacted));
                context.setWorkingMemoryPreloadSize(compacted.size());
                context.setAttribute("workingMemory.compactionIndex",
                        ((Integer) context.getAttribute("workingMemory.compactionIndex") == null ? 0
                                : (Integer) context.getAttribute("workingMemory.compactionIndex")) + 1);
                context.setAttribute("workingMemory.segmentId", "");
                context.setAttribute("workingMemory.nextSeq", 0);
                // 正文已从上下文压缩掉：只失效 workspace_read 的正文去重（避免错误返回 unchanged），
                // 保留读取时 hash，使文件未变化时 workspace_edit 仍可通过安全校验。
                context.invalidateWorkspaceReadStateContent();
            }
        } catch (Exception e) {
            log.warn("working memory compaction failed, requestId={}, errorType={}",
                    context.getRequestId(), e.getClass().getSimpleName());
        }
        context.setAttribute(REACT_LAST_PROMPT_KEY, prompt);
        log.info("react think start, requestId={}, step={}/{}, memorySize={}",
                context.getRequestId(),
                context.getCurrentStep(),
                context.getMaxStep(),
                context.getMemory() == null ? 0 : context.getMemory().size());

        RunCancellationGuard.throwIfCancelled(context);
        // 每个 step 调用模型前取空一次 mid-run guidance；取消后不会再进入这里。
        drainMidRunGuidance(context);
        ToolAskResponse response = llm.toolAsk(ToolAskRequest.builder()
                .model(resolveReactorConfig().getReactModelName())
                .maxStep(context.getMaxStep())
                .currentStep(context.getCurrentStep())
                .toolDescriptionText(toolDescriptions(context))
                .toolDefinitions(toolDefinitions(context))
                .temperature(resolveReactorConfig().getReactTemperature())
                .messages(buildToolAskMessages(context, prompt))
                .cancellationToken(context.getCancellationToken())
                .attributes(buildLedgerAttributes(context, "react_tool_ask"))
                .build());

        if (AgentRunMode.isReview(context)) context.getSkillReviewState().checkActive();
        // 取消发生在模型返回之后：丢弃本轮响应，不写 working memory，也不进入工具/收口。
        RunCancellationGuard.throwIfCancelled(context);
        Object ledgerInvocationId = response == null || response.getMetadata() == null
                ? null
                : response.getMetadata().get("ledgerLlmInvocationId");
        context.setCurrentLlmInvocationId(ledgerInvocationId == null ? null : String.valueOf(ledgerInvocationId));

        ReactThinkResult thinkResult = toThinkResult(response);
        log.info("react think result, requestId={}, step={}, completed={}, toolCalls={}, finishReason={}",
                context.getRequestId(),
                context.getCurrentStep(),
                thinkResult.isCompleted(),
                thinkResult.getToolCalls() == null ? 0 : thinkResult.getToolCalls().size(),
                thinkResult.getFinishReason());
        context.replaceLastToolCalls(thinkResult.getToolCalls());
        appendPersisted(context, LlmMessage.builder()
                .role(LlmMessageRole.ASSISTANT)
                .content(safe(thinkResult.getThought()))
                .toolCalls(thinkResult.getToolCalls())
                .build());

        trace(context).add("step " + context.getCurrentStep() + " thought: " + thinkResult.getThought());
        emit(context, "step", "react think step " + context.getCurrentStep());
        return thinkResult;
    }

    /**
     * 取空当前 Run 的 mid-run guidance，并按提交顺序写入 USER 工作记忆。
     *
     * <p>指导只作为模型上下文补充，使用既有 appendPersisted 路径持久化增量段，
     * 不伪造新的 Run 输入或 HITL 回答；无注入时不产生任何消息，行为与旧链路一致。</p>
     */
    private void drainMidRunGuidance(AgentContext context) {
        if (runInjectRegistry == null) {
            return;
        }
        String runId = context.getAttribute("runId");
        if (!StringUtils.hasText(runId)) {
            return;
        }
        List<String> guidance = runInjectRegistry.drain(runId);
        if (guidance.isEmpty()) {
            return;
        }
        for (String text : guidance) {
            appendPersisted(context, LlmMessage.builder()
                    .role(LlmMessageRole.USER)
                    .content(RunInjectRegistry.formatGuidance(text))
                    .build());
        }
        log.info("react mid-run inject applied, requestId={}, step={}, count={}",
                context.getRequestId(), context.getCurrentStep(), guidance.size());
    }

    /**
     * T-20261207-16：交付阶段未生成报告就尝试无工具终答时，最多纠偏一次。
     * 已生成报告或 report_tool 不可用时直接放行，避免把任务困死在门禁里。
     */
    @Override
    protected void afterThink(AgentContext context, ReactThinkResult thinkResult) {
        super.afterThink(context, thinkResult);
        if (!deliveryGateEnabled(context) || thinkResult == null || !thinkResult.isCompleted()) return;
        if (!ResearchDeliveryGate.shouldNudgeBeforeFinal(context, reportToolAvailable(context))) return;
        ResearchDeliveryGate.recordNudge(context);
        thinkResult.setCompleted(false);
        thinkResult.setToolCalls(new ArrayList<>());
        appendPersisted(context, LlmMessage.builder()
                .role(LlmMessageRole.USER)
                .content(ResearchDeliveryGate.finalNudge())
                .build());
        log.info("react delivery report nudge, requestId={}, step={}", context.getRequestId(), context.getCurrentStep());
    }

    @Override
    protected void act(AgentContext context, ReactThinkResult thinkResult) {
        if (thinkResult == null || thinkResult.getToolCalls() == null || thinkResult.getToolCalls().isEmpty()) {
            log.info("react act skipped, requestId={}, step={}, reason=no_tool_calls",
                    context.getRequestId(),
                    context.getCurrentStep());
            context.setLastObservation("");
            return;
        }

        // 派发前已取消：本轮一个工具都不执行，但必须补齐 TOOL 消息，避免半配对污染后续会话。
        if (RunCancellationGuard.isCancelled(context)) {
            appendCancelledToolObservations(context, thinkResult.getToolCalls());
            throw new RunCancelledException();
        }

        boolean desktopRequested = thinkResult.getToolCalls().stream().anyMatch(call -> call != null
                && call.getFunction() != null && RequestDesktopControlTool.NAME.equals(call.getFunction().getName()));
        boolean userInputRequested = thinkResult.getToolCalls().stream().anyMatch(call -> call != null
                && call.getFunction() != null && AskUserTool.NAME.equals(call.getFunction().getName()));
        if ((desktopRequested || userInputRequested) && thinkResult.getToolCalls().size() != 1) {
            String toolName = userInputRequested ? AskUserTool.NAME : RequestDesktopControlTool.NAME;
            for (ToolCall call : thinkResult.getToolCalls()) {
                if (call != null && call.getId() != null) {
                    appendPersisted(context, LlmMessage.builder().role(LlmMessageRole.TOOL).toolCallId(call.getId())
                            .content(toolName + " 必须是本轮唯一 tool call；本轮工具均未执行，请单独重试。")
                            .build());
                }
            }
            context.setLastObservation(toolName + " 必须是本轮唯一 tool call");
            return;
        }

        StringBuilder observation = new StringBuilder();
        ToolCollection toolCollection = requiredToolCollection(context);
        boolean truncated = isTruncatedFinishReason(thinkResult.getFinishReason());
        log.info("react act start, requestId={}, step={}, toolCalls={}, finishReason={}",
                context.getRequestId(),
                context.getCurrentStep(),
                thinkResult.getToolCalls().size(),
                thinkResult.getFinishReason());

        List<PreparedToolExecution> preparedExecutions = new ArrayList<>();
        int dispatchOrder = 0;
        for (ToolCall toolCall : thinkResult.getToolCalls()) {
            if (toolCall == null || toolCall.getFunction() == null) {
                continue;
            }
            ParsedToolArguments parsedArguments = parseArguments(toolCall.getFunction().getArguments());
            ToolInvokeRequest invokeRequest = toInvokeRequest(toolCall, context,
                    parsedArguments.arguments(), dispatchOrder++);
            log.info("react act invoke, requestId={}, step={}, toolName={}, toolCallId={}, argumentsValid={}",
                    context.getRequestId(),
                    context.getCurrentStep(),
                    toolCall.getFunction().getName(),
                    toolCall.getId(),
                    parsedArguments.isValid());
            if (deliveryGateEnabled(context)
                    && ResearchDeliveryGate.isBlockedTool(context, toolCall.getFunction().getName())) {
                // 即使模型幻觉调用被隐藏的工具，也不能继续执行；保持 TOOL 消息配对。
                log.info("react delivery blocked tool, requestId={}, step={}, toolName={}",
                        context.getRequestId(), context.getCurrentStep(), toolCall.getFunction().getName());
                preparedExecutions.add(PreparedToolExecution.failed(invokeRequest, java.time.Instant.now(),
                        ResearchDeliveryGate.blockedResult(context, invokeRequest)));
                continue;
            }
            if (!parsedArguments.isValid()) {
                // 参数 JSON 无效/被截断时绝不回退空参数执行工具；保留 toolCallId 返回可纠正错误。
                log.warn("react act invalid tool arguments, requestId={}, step={}, toolName={}, toolCallId={}, "
                                + "finishReason={}, error={}",
                        context.getRequestId(), context.getCurrentStep(), toolCall.getFunction().getName(),
                        toolCall.getId(), thinkResult.getFinishReason(), parsedArguments.error());
                preparedExecutions.add(PreparedToolExecution.failed(invokeRequest, java.time.Instant.now(),
                        invalidArgumentsResult(invokeRequest, truncated)));
                continue;
            }
            preparedExecutions.add(toolRunner.prepare(toolCollection, invokeRequest, context));
        }

        // code_execution 与本轮其他工作区工具共享文件，必须按模型给出的顺序执行。
        boolean serialWorkspaceExecution = preparedExecutions.stream().anyMatch(prepared ->
                "code_execution".equals(prepared.getRequest().getToolName()));
        // T-20261216-278：同批工作区/材料工具可能产生结构化边界拒绝并锁存策略，
        // 并行波次若同时启动外部工具会在锁存前执行成功。含此类触发候选与 D-092
        // 外部工具的批次改为确定性分层调度：非外部工具 → 外部触发候选 → 其余外部工具。
        boolean sourceBoundaryOrdering = !serialWorkspaceExecution && !AgentRunMode.isReview(context)
                && requiresSourceBoundaryOrdering(preparedExecutions);
        List<Integer> readyInModelOrder = new ArrayList<>();
        List<Integer> tier0 = new ArrayList<>();
        List<Integer> tier1 = new ArrayList<>();
        List<Integer> tier2 = new ArrayList<>();
        for (int index = 0; index < preparedExecutions.size(); index++) {
            PreparedToolExecution prepared = preparedExecutions.get(index);
            if (!prepared.isReady()) continue;
            readyInModelOrder.add(index);
            if (!sourceBoundaryOrdering) continue;
            String toolName = prepared.getRequest().getToolName();
            boolean blockedExternal = toolName != null
                    && SourceBoundaryPolicy.BLOCKED_EXTERNAL_TOOLS.contains(toolName);
            if (!blockedExternal) {
                tier0.add(index);
            } else if (mayTriggerWorkspaceBoundary(prepared)) {
                tier1.add(index);
            } else {
                tier2.add(index);
            }
        }
        List<Integer> scheduleOrder = new ArrayList<>(preparedExecutions.size());
        if (sourceBoundaryOrdering) {
            scheduleOrder.addAll(tier0);
            scheduleOrder.addAll(tier1);
            scheduleOrder.addAll(tier2);
        } else {
            scheduleOrder.addAll(readyInModelOrder);
        }

        List<CompletableFuture<ToolExecutionResult>> executionFutures =
                new ArrayList<>(Collections.nCopies(preparedExecutions.size(), null));
        for (int index = 0; index < preparedExecutions.size(); index++) {
            PreparedToolExecution prepared = preparedExecutions.get(index);
            if (!prepared.isReady()) {
                executionFutures.set(index, CompletableFuture.completedFuture(prepared.getPreparationFailure()));
            }
        }
        if (serialWorkspaceExecution || AgentRunMode.isReview(context) || toolBatchExecutor == null) {
            List<Integer> serialOrder = serialWorkspaceExecution || AgentRunMode.isReview(context)
                    ? readyInModelOrder : scheduleOrder;
            for (int index : serialOrder) {
                PreparedToolExecution prepared = preparedExecutions.get(index);
                executionFutures.set(index, CompletableFuture.completedFuture(executePrepared(prepared, context)));
            }
        } else {
            // 单轮调用数可能大于每 Run 配额；按配额切波，波与波之间串行。
            // 这样同一批任务不会因为“自己等自己的 Run 配额”而触发排队超时。
            int waveSize = Math.max(1, toolExecutor().maxPerRun());
            boolean cancelled;
            if (sourceBoundaryOrdering) {
                cancelled = scheduleBatchTier(tier0, waveSize, preparedExecutions, context, executionFutures)
                        || scheduleBatchTier(tier1, 1, preparedExecutions, context, executionFutures)
                        || scheduleBatchTier(tier2, waveSize, preparedExecutions, context, executionFutures);
            } else {
                cancelled = scheduleBatchTier(readyInModelOrder, waveSize, preparedExecutions, context, executionFutures);
            }
            if (cancelled) {
                // 已取消时不再派发后续层级/波次；仍未执行的工具补取消结果，保持消息配对与顺序。
                for (int index = 0; index < preparedExecutions.size(); index++) {
                    if (executionFutures.get(index) != null) continue;
                    PreparedToolExecution remaining = preparedExecutions.get(index);
                    executionFutures.set(index, CompletableFuture.completedFuture(remaining.isReady()
                            ? toolRunner.cancel(remaining, context)
                            : remaining.getPreparationFailure()));
                }
            }
        }

        for (int index = 0; index < preparedExecutions.size(); index++) {
            PreparedToolExecution prepared = preparedExecutions.get(index);
            ToolExecutionResult executionResult = executionFutures.get(index).join();
            appendPersisted(context, LlmMessage.builder()
                    .role(LlmMessageRole.TOOL)
                    .toolCallId(prepared.getRequest().getToolCallId())
                    .content(buildToolResponseContent(executionResult))
                    .build());
            context.appendToolExecutionResult(executionResult);
            if (AgentRunMode.isReview(context)) context.getSkillReviewState().toolResult(executionResult.getToolName(), executionResult.isSuccess());

            if (!observation.isEmpty()) {
                observation.append("\n");
            }
            observation.append("[").append(executionResult.getToolCallId()).append("] ")
                    .append(executionResult.getToolName()).append(": ")
                    .append(resolveToolObservation(executionResult));
            trace(context).add("step " + context.getCurrentStep() + " act: " + executionResult.getToolName());
            log.info("react act result, requestId={}, step={}, toolName={}, toolCallId={}, success={}, status={}, errorCode={}",
                    context.getRequestId(),
                    context.getCurrentStep(),
                    executionResult.getToolName(),
                    executionResult.getToolCallId(),
                    executionResult.isSuccess(),
                    executionResult.getStatus(),
                    executionResult.getErrorCode());
            emit(context, "tool", executionResult);
            if (RequestDesktopControlTool.NAME.equals(executionResult.getToolName())
                    && executionResult.isSuccess() && "waiting_user_input".equals(executionResult.getStatus())) {
                DesktopSessionPort.OpenedDesktop opened = context.getAttribute(RequestDesktopControlTool.OPENED_ATTRIBUTE);
                if (opened == null) throw new IllegalStateException("桌面打开结果丢失");
                Object reason = prepared.getRequest().getArguments().get("reason");
                throw new DesktopControlRequiredException(String.valueOf(reason), opened.url(),
                        opened.holdUntil(), executionResult.getToolCallId());
            }
            if (AskUserTool.NAME.equals(executionResult.getToolName())
                    && executionResult.isSuccess() && "waiting_user_input".equals(executionResult.getStatus())) {
                UserInputRequestRecord request = context.getAttribute(AskUserTool.RECORD_ATTRIBUTE);
                if (request == null) throw new IllegalStateException("用户提问记录丢失");
                throw new UserInputRequiredException(request);
            }
        }

        // 工具自然结束后再统一退出：已完成结果已落账，未开始的工具由 executePrepared 标记为未执行。
        RunCancellationGuard.throwIfCancelled(context);

        activateDeliveryPhaseIfNeeded(context);
        announceReportReadyIfNeeded(context);

        context.setLastObservation(observation.toString());
        log.info("react act completed, requestId={}, step={}, toolCount={}",
                context.getRequestId(),
                context.getCurrentStep(),
                preparedExecutions.size());
        emit(context, "status", "react act step " + context.getCurrentStep() + " completed");
    }

    /**
     * 同批存在可能锁存来源边界策略的工作区/材料工具，且存在 D-092 外部工具时，
     * 需要分层调度以保证外部工具在边界拒绝锁存之后才检查执行。
     */
    private boolean requiresSourceBoundaryOrdering(List<PreparedToolExecution> preparedExecutions) {
        boolean triggerCandidate = false;
        boolean blockedExternal = false;
        for (PreparedToolExecution prepared : preparedExecutions) {
            if (prepared == null || !prepared.isReady()) continue;
            String toolName = prepared.getRequest().getToolName();
            if (mayTriggerWorkspaceBoundary(prepared)) triggerCandidate = true;
            if (toolName != null && SourceBoundaryPolicy.BLOCKED_EXTERNAL_TOOLS.contains(toolName)) {
                blockedExternal = true;
            }
        }
        return triggerCandidate && blockedExternal;
    }

    /** 这些工具会经过工作区/材料路径解析，可能返回结构化 workspace_path_rejected 并锁存策略。 */
    private boolean mayTriggerWorkspaceBoundary(PreparedToolExecution prepared) {
        BaseTool tool = prepared == null ? null : prepared.getTool();
        return tool instanceof WorkspaceFileTool
                || tool instanceof MaterialTool
                || tool instanceof CodeInterpreterTool;
    }

    private boolean scheduleBatchTier(List<Integer> indices,
                                      int waveSize,
                                      List<PreparedToolExecution> preparedExecutions,
                                      AgentContext context,
                                      List<CompletableFuture<ToolExecutionResult>> executionFutures) {
        if (RunCancellationGuard.isCancelled(context)) return true;
        for (int start = 0; start < indices.size(); start += waveSize) {
            int end = Math.min(indices.size(), start + waveSize);
            List<CompletableFuture<ToolExecutionResult>> wave = new ArrayList<>(end - start);
            for (int position = start; position < end; position++) {
                int index = indices.get(position);
                PreparedToolExecution prepared = preparedExecutions.get(index);
                CompletableFuture<ToolExecutionResult> future = submitPrepared(prepared, context);
                executionFutures.set(index, future);
                wave.add(future);
            }
            CompletableFuture.allOf(wave.toArray(new CompletableFuture[0])).join();
            if (RunCancellationGuard.isCancelled(context)) return true;
        }
        return false;
    }

    private CompletableFuture<ToolExecutionResult> submitPrepared(PreparedToolExecution prepared, AgentContext context) {
        return toolExecutor().submit(new ReActToolBatchExecutor.ToolTask() {
            @Override
            public String userId() { return context.getUserId(); }
            @Override
            public String runId() { return context.getAttribute("runId"); }
            @Override
            public String traceId() {
                return StringUtils.hasText(context.getTraceId())
                        ? context.getTraceId() : context.getRequestId();
            }
            @Override
            public String toolCallId() { return prepared.getRequest().getToolCallId(); }
            @Override
            public String toolName() { return prepared.getRequest().getToolName(); }
            @Override
            public RunCancellationToken cancellationToken() { return context.getCancellationToken(); }
            @Override
            public ToolExecutionResult execute() { return executePrepared(prepared, context); }
            @Override
            public ToolExecutionResult cancelled() { return toolRunner.cancel(prepared, context); }
            @Override
            public ToolExecutionResult rejected(String errorCode, String message) {
                return queueFailureResult(prepared, errorCode, message);
            }
        });
    }

    private ToolExecutionResult executePrepared(PreparedToolExecution prepared, AgentContext context) {
        if (RunCancellationGuard.isCancelled(context)) {
            // 不再开始新工具；已开始的工具允许自然结束，真实副作用不回滚，但 invocation 必须收口为 CANCELLED。
            return toolRunner.cancel(prepared, context);
        }
        try {
            return toolRunner.execute(prepared, context);
        } catch (RuntimeException exception) {
            // D-021 / P2-8：异常 message 可能含工具参数或用户内容，对外只给稳定错误码与通用文案。
            log.error("react prepared tool execution failed unexpectedly, toolName={}, toolCallId={}, errorType={}",
                    prepared.getRequest().getToolName(), prepared.getRequest().getToolCallId(),
                    exception.getClass().getSimpleName());
            return ToolExecutionResult.builder()
                    .toolName(prepared.getRequest().getToolName())
                    .toolCallId(prepared.getRequest().getToolCallId())
                    .sourceType(prepared.getRequest().getSourceHint())
                    .success(false)
                    .status("failed")
                    .errorCode("tool_execute_error")
                    .errorMessage("工具执行异常。")
                    .arguments(new LinkedHashMap<>(prepared.getRequest().getArguments()))
                    .metadata(new LinkedHashMap<>(prepared.getRequest().getMetadata()))
                    .outputText("工具执行异常。")
                    .llmObservation("工具 " + prepared.getRequest().getToolName() + " 执行异常，请基于已完成的其他工具结果继续决策。")
                    .structuredOutput(Map.of("toolName", prepared.getRequest().getToolName(), "errorCode", "tool_execute_error"))
                    .ledgerFacts(List.of())
                    .artifactRefs(List.of())
                    .attributes(new LinkedHashMap<>())
                    .startedAt(prepared.getStartedAt())
                    .finishedAt(java.time.Instant.now())
                    .durationMs(java.time.Duration.between(prepared.getStartedAt(), java.time.Instant.now()).toMillis())
                    .build();
        }
    }

    /** 未派发的 tool call 补一条“已取消，未执行”的 TOOL 观察，保持消息配对合法。 */
    private void appendCancelledToolObservations(AgentContext context, List<ToolCall> toolCalls) {
        if (toolCalls == null) return;
        for (ToolCall toolCall : toolCalls) {
            if (toolCall == null || toolCall.getId() == null) continue;
            appendPersisted(context, LlmMessage.builder()
                    .role(LlmMessageRole.TOOL)
                    .toolCallId(toolCall.getId())
                    .content("已取消，未执行。")
                    .build());
        }
    }

    /** 队列满/排队超时的稳定失败结果；不启动工具、不写工具调用账本。 */
    private ToolExecutionResult queueFailureResult(PreparedToolExecution prepared, String errorCode, String message) {
        java.time.Instant now = java.time.Instant.now();
        String toolName = prepared.getRequest().getToolName();
        String observation = "TOOL_QUEUE_TIMEOUT".equals(errorCode)
                ? "工具 " + toolName + " 排队超时，未执行。当前任务较多，请稍后重试。"
                : "工具 " + toolName + " 因当前任务较多未执行，请稍后重试。";
        return ToolExecutionResult.builder()
                .toolName(toolName)
                .toolCallId(prepared.getRequest().getToolCallId())
                .sourceType(prepared.getRequest().getSourceHint())
                .success(false)
                .status("failed")
                .errorCode(errorCode)
                .errorMessage(message)
                .arguments(new LinkedHashMap<>(prepared.getRequest().getArguments()))
                .metadata(new LinkedHashMap<>(prepared.getRequest().getMetadata()))
                .outputText(observation)
                .llmObservation(observation)
                .structuredOutput(Map.of("toolName", toolName, "errorCode", errorCode, "retryable", true))
                .ledgerFacts(List.of())
                .artifactRefs(List.of())
                .attributes(new LinkedHashMap<>())
                .startedAt(prepared.getStartedAt() == null ? now : prepared.getStartedAt())
                .finishedAt(now)
                .durationMs(prepared.getStartedAt() == null ? 0L
                        : java.time.Duration.between(prepared.getStartedAt(), now).toMillis())
                .build();
    }

    private ReActToolBatchExecutor toolExecutor() {
        return toolBatchExecutor;
    }

    @Override
    protected String finalizeRun(AgentContext context, ReactThinkResult thinkResult) {
        if (thinkResult != null && thinkResult.isCompleted()) {
            context.setCompleted(Boolean.TRUE);
            if (!StringUtils.hasText(context.getFinishReason())) {
                context.setFinishReason(StringUtils.hasText(thinkResult.getFinishReason())
                        ? thinkResult.getFinishReason()
                        : "llm_completed");
            }
        }
        String result = resolveResult(context, thinkResult);
        context.setResult(result);
        context.setAttribute(REACT_RESULT_KEY, result);
        log.info("react finalize, requestId={}, finishReason={}, resultLength={}",
                context.getRequestId(),
                context.getFinishReason(),
                result == null ? 0 : result.length());
        return result;
    }

    private ReactorConfig resolveReactorConfig() {
        return runtimeDependencies.reactorConfig();
    }

    /** 构造本次运行保持稳定的 SYSTEM 指令和工具目录，不重复拼接历史消息。 */
    private String buildSystemPrompt(AgentContext context) {
        String toolList = requiredToolCollection(context).listTools().stream()
                .sorted(Comparator.comparing(tool -> tool.name(), String.CASE_INSENSITIVE_ORDER))
                .map(tool -> "- name: " + tool.name()
                        + "\n  description: " + tool.description()
                        + "\n  params: " + tool.params())
                .collect(java.util.stream.Collectors.joining("\n"));
        String rendered = promptTemplateRenderer.render(resolveReactorConfig().resolveReactSystemPrompt(),
                Map.of("tool_list", toolList));
        String prompt = com.flocier.domain.agent.runtime.agent.react.prompt.IntentGatedPrompt
                .select(context.getQuery(), requiredToolCollection(context)).appendTo(rendered);
        return requiredToolCollection(context).getOptional("skill_view")
                .filter(SkillViewTool.class::isInstance)
                .map(SkillViewTool.class::cast)
                .map(view -> prompt.contains(SkillPromptIndexBuilder.OPEN)
                        ? prompt : prompt.stripTrailing() + "\n\n" + view.promptIndex())
                .orElse(prompt);
    }

    /** 当前 USER 只追加一次；query 与 task 不同时一起保留以免丢失原话。 */
    private String buildUserTaskMessage(AgentContext context) {
        String query = context.getQuery();
        String task = context.getTask();
        if (!StringUtils.hasText(query)) {
            return task;
        }
        if (!StringUtils.hasText(task) || query.trim().equals(task.trim())) {
            return query;
        }
        return "用户原话：\n" + query + "\n\n当前任务：\n" + task;
    }

    @SuppressWarnings("unchecked")
    private List<String> trace(AgentContext context) {
        return context.getAttribute(REACT_TRACE_KEY);
    }

    private String safe(Object value) {
        return value == null ? "" : String.valueOf(value);
    }

    private ToolCollection requiredToolCollection(AgentContext context) {
        if (context.getToolCollection() == null) {
            throw new IllegalStateException("ToolCollection has not been initialized");
        }
        return context.getToolCollection();
    }

    private ToolInvokeRequest toInvokeRequest(ToolCall toolCall, AgentContext context,
                                             Map<String, Object> arguments, int dispatchOrder) {
        return ToolInvokeRequest.builder()
                .toolName(toolCall.getFunction().getName())
                .toolCallId(toolCall.getId())
                .arguments(arguments)
                .metadata(buildToolInvokeMetadata(context, dispatchOrder))
                .requestId(context.getRequestId())
                .sessionId(context.getSessionId())
                .step(context.getCurrentStep())
                .build();
    }

    private Map<String, Object> buildToolInvokeMetadata(AgentContext context, int dispatchOrder) {
        Map<String, Object> metadata = new LinkedHashMap<>();
        if (StringUtils.hasText(context.getCurrentLlmInvocationId())) {
            metadata.put("llmInvocationId", context.getCurrentLlmInvocationId());
        }
        metadata.put("dispatchOrder", dispatchOrder);
        return metadata;
    }

    private static final String INVALID_TOOL_ARGUMENTS_CODE = "invalid_tool_arguments";

    /** 工具参数 JSON 的解析结果；失败时绝不回退空参数执行工具。 */
    private record ParsedToolArguments(Map<String, Object> arguments, String error) {
        boolean isValid() {
            return error == null;
        }
    }

    private ParsedToolArguments parseArguments(String arguments) {
        if (!StringUtils.hasText(arguments)) {
            return new ParsedToolArguments(Map.of(), null);
        }
        try {
            Map<String, Object> parsed = JSON.parseObject(arguments, new TypeReference<Map<String, Object>>() {
            });
            if (parsed == null) {
                log.warn("parse tool call payload failed, errorType=NonObjectPayload");
                return new ParsedToolArguments(Map.of(), "NonObjectPayload");
            }
            return new ParsedToolArguments(parsed, null);
        } catch (Exception e) {
            log.warn("parse tool call payload failed, errorType={}",
                    e.getClass().getSimpleName());
            return new ParsedToolArguments(Map.of(), e.getClass().getSimpleName());
        }
    }

    private boolean isTruncatedFinishReason(String finishReason) {
        return finishReason != null && "LENGTH".equalsIgnoreCase(finishReason.trim());
    }

    /** 参数 JSON 无效/被截断时的受控失败结果：不执行工具，保留 toolCallId 供模型纠正后重试。 */
    private ToolExecutionResult invalidArgumentsResult(ToolInvokeRequest request, boolean truncated) {
        java.time.Instant now = java.time.Instant.now();
        String toolName = request.getToolName();
        String reason = truncated
                ? "模型输出达到长度上限被截断（finishReason=LENGTH），工具参数 JSON 不完整。"
                : "工具参数 JSON 无效或可能被截断，无法解析为对象。";
        String observation = "tool_ok=false\nstatus=failed\nerrorCode=" + INVALID_TOOL_ARGUMENTS_CODE + "\n"
                + "原因：" + reason + "工具 " + toolName + " 未执行。\n"
                + "下一步：请检查参数 JSON 是否完整后重试；若需写入大段内容，请缩小单次写入内容、拆分文件或分批写入（编辑）。";
        Map<String, Object> structured = new LinkedHashMap<>();
        structured.put("toolName", toolName);
        structured.put("status", "failed");
        structured.put("errorCode", INVALID_TOOL_ARGUMENTS_CODE);
        structured.put("retryable", true);
        structured.put("truncated", truncated);
        return ToolExecutionResult.builder()
                .toolName(toolName)
                .toolCallId(request.getToolCallId())
                .sourceType(request.getSourceHint())
                .success(false)
                .status("failed")
                .errorCode(INVALID_TOOL_ARGUMENTS_CODE)
                .errorMessage(truncated ? "工具参数因输出截断而不完整。" : "工具参数 JSON 无效。")
                .arguments(request.getArguments() == null
                        ? new LinkedHashMap<>() : new LinkedHashMap<>(request.getArguments()))
                .metadata(request.getMetadata() == null
                        ? new LinkedHashMap<>() : new LinkedHashMap<>(request.getMetadata()))
                .outputText(observation)
                .llmObservation(observation)
                .structuredOutput(structured)
                .ledgerFacts(List.of())
                .artifactRefs(List.of())
                .attributes(new LinkedHashMap<>())
                .startedAt(now)
                .finishedAt(now)
                .durationMs(0L)
                .build();
    }

    private ReactThinkResult toThinkResult(ToolAskResponse response) {
        if (response == null) {
            return ReactThinkResult.builder()
                    .completed(true)
                    .thought("")
                    .finishReason("empty_toolAsk_response")
                    .rawResponse("")
                    .toolCalls(List.of())
                    .build();
        }
        boolean completed = response.isCompleted() || response.getToolCalls() == null || response.getToolCalls().isEmpty();
        return ReactThinkResult.builder()
                .completed(completed)
                .thought(response.getThought())
                .finishReason(response.getFinishReason())
                .rawResponse(response.getRawResponse())
                .toolCalls(response.getToolCalls() == null ? List.of() : response.getToolCalls())
                .build();
    }

    /** 模型实际输入为稳定 SYSTEM 加有序原生消息，供工具调用后继续对话。 */
    private List<LlmMessage> buildToolAskMessages(AgentContext context, String prompt) {
        List<LlmMessage> messages = new ArrayList<>();
        messages.add(LlmMessage.builder()
                .role(LlmMessageRole.SYSTEM)
                .content(prompt)
                .build());
        messages.addAll(context.getMemory());
        return messages;
    }

    private String buildToolResponseContent(ToolExecutionResult executionResult) {
        return resolveToolObservation(executionResult);
    }

    /** 并发工具只在主线程的有序汇总处追加，数据库序号与模型输入顺序一致。 */
    private void appendPersisted(AgentContext context, LlmMessage message) {
        if (workingMemoryEnabled && !AgentRunMode.isReview(context)) {
            String segmentId = context.getAttribute("workingMemory.segmentId");
            if (!StringUtils.hasText(segmentId)) {
                Integer compactIndex = context.getAttribute("workingMemory.compactionIndex");
                segmentId = compactIndex == null || compactIndex == 0 ? context.getRequestId()
                        : "wm-segment-" + UUID.nameUUIDFromBytes(
                                (context.getRequestId() + ":" + compactIndex).getBytes(StandardCharsets.UTF_8));
            }
            Integer nextSeq = context.getAttribute("workingMemory.nextSeq");
            int seqNo = nextSeq == null ? 0 : nextSeq;
            workingMemoryRepository.appendMessage(context.getSessionId(), segmentId,
                    (String) context.getAttribute("runId"), seqNo, message);
            context.setAttribute("workingMemory.segmentId", segmentId);
            context.setAttribute("workingMemory.nextSeq", seqNo + 1);
        }
        context.appendMemory(message);
    }

    /**
     * TOOL message 与 lastObservation 优先消费工具自带 llmObservation，
     * 只有旧协议或兼容路径下才回退到通用文本结果。
     */
    private String resolveToolObservation(ToolExecutionResult executionResult) {
        if (executionResult == null) {
            return "";
        }
        if (StringUtils.hasText(executionResult.getLlmObservation())) {
            return executionResult.getLlmObservation();
        }
        return safe(executionResult.getPreferredObservationText());
    }

    private Map<String, Object> buildLedgerAttributes(AgentContext context, String scene) {
        Map<String, Object> attributes = new HashMap<>();
        attributes.put("mode", "toolAsk");
        attributes.put(AgentRunMode.ATTRIBUTE, context.getRunMode().name());
        attributes.put("scene", scene);
        putIfPresent(attributes, "agentId", context.getAttribute("agentId"));
        putIfPresent(attributes, "runId", context.getAttribute("runId"));
        attributes.put("requestId", context.getRequestId());
        attributes.put("sessionId", context.getSessionId());
        attributes.put("traceId", StringUtils.hasText(context.getTraceId()) ? context.getTraceId() : context.getRequestId());
        attributes.put("step", context.getCurrentStep());
        return attributes;
    }

    /** 保留父请求定义前缀，执行权限由运行模式及独立集合控制。 */
    private String toolDescriptions(AgentContext context) {
        String frozen = context.getAttribute("review.toolDescriptions");
        return AgentRunMode.isReview(context) && frozen != null ? frozen : visibleTools(context).describeTools();
    }

    private Map<String, Object> toolDefinitions(AgentContext context) {
        Map<String, Object> frozen = context.getAttribute("review.toolDefinitions");
        return AgentRunMode.isReview(context) && frozen != null ? frozen : visibleTools(context).exportToolDefinitions();
    }

    /** T-20261207-16：交付阶段隐藏研究类工具，使模型只能走报告/工作区/终答；来源边界策略同样隐藏被阻断工具。 */
    private ToolCollection visibleTools(AgentContext context) {
        ToolCollection tools = requiredToolCollection(context);
        if (deliveryGateEnabled(context)) tools = ResearchDeliveryGate.visibleTools(context, tools);
        return SourceBoundaryPolicy.visibleTools(context, tools);
    }

    private boolean deliveryGateEnabled(AgentContext context) {
        if (AgentRunMode.isReview(context) || runtimeDependencies == null) return false;
        ReactorConfig config = runtimeDependencies.reactorConfig();
        return config != null && config.isResearchDeliveryGateEnabled();
    }

    private boolean reportToolAvailable(AgentContext context) {
        return context != null && ResearchDeliveryGate.reportToolAvailable(context.getToolCollection());
    }

    private void activateDeliveryPhaseIfNeeded(AgentContext context) {
        if (!deliveryGateEnabled(context)) return;
        String reason = ResearchDeliveryGate.activationReason(context,
                researchToolCallBudget(), researchTimeBudgetSeconds(), System.currentTimeMillis());
        if (!ResearchDeliveryGate.activate(context, reason)) return;
        boolean reportAvailable = reportToolAvailable(context);
        appendPersisted(context, LlmMessage.builder()
                .role(LlmMessageRole.USER)
                .content(ResearchDeliveryGate.directive(reportAvailable))
                .build());
        context.setAttribute(ResearchDeliveryGate.DIRECTIVE_ATTRIBUTE, true);
        emit(context, "status", "research delivery phase started");
        log.info("react delivery phase activated, requestId={}, step={}, reason={}, reportToolAvailable={}",
                context.getRequestId(), context.getCurrentStep(), reason, reportAvailable);
    }

    /** 报告一旦生成，注入一次“直接终答”指令并锁定重复生成/全文读取。 */
    private void announceReportReadyIfNeeded(AgentContext context) {
        if (!deliveryGateEnabled(context) || !ResearchDeliveryGate.isDeliveryPhase(context)
                || !ResearchDeliveryGate.reportDelivered(context)
                || Boolean.TRUE.equals(context.getAttribute(ResearchDeliveryGate.REPORT_READY_DIRECTIVE_ATTRIBUTE))) {
            return;
        }
        String artifactId = ResearchDeliveryGate.firstReportArtifactId(context);
        if (!StringUtils.hasText(artifactId)) return;
        appendPersisted(context, LlmMessage.builder()
                .role(LlmMessageRole.USER)
                .content(ResearchDeliveryGate.reportReadyDirective(context))
                .build());
        context.setAttribute(ResearchDeliveryGate.REPORT_READY_DIRECTIVE_ATTRIBUTE, true);
        emit(context, "status", "research report ready");
        log.info("react delivery report ready, requestId={}, step={}, artifactId={}",
                context.getRequestId(), context.getCurrentStep(), artifactId);
    }

    private int researchToolCallBudget() {
        Integer configured = resolveReactorConfig().getResearchToolCallBudget();
        return configured == null || configured < 1 ? 12 : configured;
    }

    private int researchTimeBudgetSeconds() {
        Integer configured = resolveReactorConfig().getResearchTimeBudgetSeconds();
        return configured == null || configured < 1 ? 300 : configured;
    }

    private void putIfPresent(Map<String, Object> target, String key, Object value) {
        if (value != null) {
            target.put(key, value);
        }
    }

}
