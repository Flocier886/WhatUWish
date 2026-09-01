package com.flocier.domain.agent.runtime.agent.react;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.TypeReference;
import com.flocier.domain.agent.reactor.config.ReactorConfig;
import com.flocier.domain.agent.runtime.RuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.AbstractThinkActAgent;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.plan.ReactThinkResult;
import com.flocier.domain.agent.runtime.agent.react.prompt.ReactPromptTemplateRenderer;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollectionFactory;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.PreparedToolExecution;
import com.flocier.domain.agent.runtime.agent.tool.ToolRunner;
import com.flocier.domain.agent.runtime.llm.LLM;
import com.flocier.domain.agent.runtime.llm.message.LlmMessage;
import com.flocier.domain.agent.runtime.llm.message.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.message.ToolCall;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import jakarta.annotation.Resource;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.stream.Collectors;

@Slf4j
@Component
public class ReActAgent extends AbstractThinkActAgent {

    public static final String REACT_TRACE_KEY = "react.trace";
    public static final String REACT_RESULT_KEY = "react.result";
    public static final String REACT_LAST_PROMPT_KEY = "react.lastPrompt";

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

    @Override
    protected void initialize(AgentContext context) {
        super.initialize(context);
        if (context.getMaxStep() == null) {
            context.setMaxStep(resolveReactorConfig().getReactMaxSteps());
        }
        context.setAttribute("reactModel", resolveReactorConfig().getReactModelName());
        if (context.getToolCollection() == null) {
            context.setToolCollection(toolCollectionFactory.create(context));
        }
        context.setAttribute(REACT_TRACE_KEY, new ArrayList<String>());
        emit(context, "status", "react agent started");
    }

    @Override
    protected ReactThinkResult think(AgentContext context) {
        String prompt = buildThinkPrompt(context);
        context.setAttribute(REACT_LAST_PROMPT_KEY, prompt);
        log.info("react think start, requestId={}, step={}/{}, memorySize={}",
                context.getRequestId(),
                context.getCurrentStep(),
                context.getMaxStep(),
                context.getMemory() == null ? 0 : context.getMemory().size());

        ToolAskResponse response = llm.toolAsk(ToolAskRequest.builder()
                .model(resolveReactorConfig().getReactModelName())
                .maxStep(context.getMaxStep())
                .currentStep(context.getCurrentStep())
                .toolDescriptionText(requiredToolCollection(context).describeTools())
                .toolDefinitions(requiredToolCollection(context).exportToolDefinitions())
                .temperature(resolveReactorConfig().getReactTemperature())
                .messages(buildToolAskMessages(prompt))
                .attributes(buildLedgerAttributes(context, "react_tool_ask"))
                .build());

        Object ledgerInvocationId = response == null || response.getMetadata() == null
                ? null
                : response.getMetadata().get("ledgerLlmInvocationId");
        context.setCurrentLlmInvocationId(ledgerInvocationId == null ? null : String.valueOf(ledgerInvocationId));

        ReactThinkResult thinkResult = toThinkResult(response);
        log.info("react think result, requestId={}, step={}, completed={}, toolCalls={}, finishReason={}, thought={}",
                context.getRequestId(),
                context.getCurrentStep(),
                thinkResult.isCompleted(),
                thinkResult.getToolCalls() == null ? 0 : thinkResult.getToolCalls().size(),
                thinkResult.getFinishReason(),
                shorten(thinkResult.getThought()));
        context.replaceLastToolCalls(thinkResult.getToolCalls());
        context.appendMemory(LlmMessage.builder()
                .role(LlmMessageRole.ASSISTANT)
                .content(safe(thinkResult.getThought()))
                .toolCalls(thinkResult.getToolCalls())
                .build());

        trace(context).add("step " + context.getCurrentStep() + " thought: " + thinkResult.getThought());
        emit(context, "step", "react think step " + context.getCurrentStep());
        return thinkResult;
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

        StringBuilder observation = new StringBuilder();
        ToolCollection toolCollection = requiredToolCollection(context);
        log.info("react act start, requestId={}, step={}, toolCalls={}",
                context.getRequestId(),
                context.getCurrentStep(),
                thinkResult.getToolCalls().size());

        List<PreparedToolExecution> preparedExecutions = new ArrayList<>();
        int dispatchOrder = 0;
        for (ToolCall toolCall : thinkResult.getToolCalls()) {
            if (toolCall == null || toolCall.getFunction() == null) {
                continue;
            }
            ToolInvokeRequest invokeRequest = toInvokeRequest(toolCall, context, dispatchOrder++);
            log.info("react act invoke, requestId={}, step={}, toolName={}, toolCallId={}, arguments={}",
                    context.getRequestId(),
                    context.getCurrentStep(),
                    toolCall.getFunction().getName(),
                    toolCall.getId(),
                    toolCall.getFunction().getArguments());
            preparedExecutions.add(toolRunner.prepare(toolCollection, invokeRequest, context));
        }

        List<CompletableFuture<ToolExecutionResult>> executionFutures = preparedExecutions.stream()
                .map(prepared -> prepared.isReady()
                        ? CompletableFuture.supplyAsync(() -> executePrepared(prepared, context), toolExecutor())
                        : CompletableFuture.completedFuture(prepared.getPreparationFailure()))
                .toList();
        CompletableFuture.allOf(executionFutures.toArray(new CompletableFuture[0])).join();

        for (int index = 0; index < preparedExecutions.size(); index++) {
            PreparedToolExecution prepared = preparedExecutions.get(index);
            ToolExecutionResult executionResult = executionFutures.get(index).join();
            context.appendToolExecutionResult(executionResult);
            context.appendMemory(LlmMessage.builder()
                    .role(LlmMessageRole.TOOL)
                    .toolCallId(prepared.getRequest().getToolCallId())
                    .content(buildToolResponseContent(executionResult))
                    .build());

            if (!observation.isEmpty()) {
                observation.append("\n");
            }
            observation.append("[").append(executionResult.getToolCallId()).append("] ")
                    .append(executionResult.getToolName()).append(": ")
                    .append(resolveToolObservation(executionResult));
            trace(context).add("step " + context.getCurrentStep() + " act: " + executionResult.getToolName());
            log.info("react act result, requestId={}, step={}, toolName={}, success={}, output={}",
                    context.getRequestId(),
                    context.getCurrentStep(),
                    executionResult.getToolName(),
                    executionResult.isSuccess(),
                    shorten(resolveToolObservation(executionResult)));
            emit(context, "tool", executionResult);
        }

        context.setLastObservation(observation.toString());
        log.info("react act completed, requestId={}, step={}, observation={}",
                context.getRequestId(),
                context.getCurrentStep(),
                shorten(context.getLastObservation()));
        emit(context, "status", "react act step " + context.getCurrentStep() + " completed");
    }

    private ToolExecutionResult executePrepared(PreparedToolExecution prepared, AgentContext context) {
        try {
            return toolRunner.execute(prepared, context);
        } catch (RuntimeException exception) {
            log.error("react prepared tool execution failed unexpectedly, toolName={}, toolCallId={}",
                    prepared.getRequest().getToolName(), prepared.getRequest().getToolCallId(), exception);
            return ToolExecutionResult.builder()
                    .toolName(prepared.getRequest().getToolName())
                    .toolCallId(prepared.getRequest().getToolCallId())
                    .sourceType(prepared.getRequest().getSourceHint())
                    .success(false)
                    .status("failed")
                    .errorCode("tool_execute_error")
                    .errorMessage(exception.getMessage())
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

    private java.util.concurrent.Executor toolExecutor() {
        return toolBatchExecutor == null ? Runnable::run : toolBatchExecutor;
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
        String result = super.finalizeRun(context, thinkResult);
        context.setAttribute(REACT_RESULT_KEY, result);
        log.info("react finalize, requestId={}, finishReason={}, result={}",
                context.getRequestId(),
                context.getFinishReason(),
                shorten(result));
        emit(context, "complete", context.getFinishReason());
        return result;
    }

    private ReactorConfig resolveReactorConfig() {
        return runtimeDependencies.reactorConfig();
    }

    private String buildThinkPrompt(AgentContext context) {
        boolean firstRound = isFirstRound(context);
        String template = firstRound
                ? resolveReactorConfig().resolveReactSystemPrompt()
                : resolveReactorConfig().resolveReactNextStepPrompt();

        Map<String, String> variables = new HashMap<>();
        variables.put("query", safe(context.getQuery()));
        variables.put("task", safe(context.getTask()));
        variables.put("memory_prompt", safe(context.getMemoryPrompt()));
        variables.put("current_step", String.valueOf(context.getCurrentStep()));
        variables.put("max_step", String.valueOf(context.getMaxStep()));
        variables.put("tool_list", requiredToolCollection(context).describeTools());
        variables.put("memory", buildPromptMemoryText(context, firstRound));
        variables.put("last_thought", firstRound ? "" : safe(context.getLastThought()));
        variables.put("last_observation", firstRound ? "" : safe(context.getLastObservation()));
        return promptTemplateRenderer.render(template, variables);
    }

    @SuppressWarnings("unchecked")
    private List<String> trace(AgentContext context) {
        return context.getAttribute(REACT_TRACE_KEY);
    }

    /**
     * Prompt 中的工作记忆需要做一层裁剪，避免把同一语义通过 task、last_*、
     * 以及 raw memory 三个入口重复注入。
     */
    private String buildPromptMemoryText(AgentContext context, boolean firstRound) {
        List<LlmMessage> promptMemory = new ArrayList<>(context.getMemory());
        if (!firstRound) {
            trimLatestStepDuplicates(promptMemory, context);
        }
        return promptMemory.stream()
                .filter(message -> shouldKeepInPromptMemory(message, context))
                .map(message -> "[" + message.getRole() + "] " + safe(message.getContent()).trim())
                .collect(Collectors.joining("\n"));
    }

    /**
     * 后续轮次里，上一轮思考与工具观察会通过 last_* 单独注入，
     * 这里把尾部对应消息移除，防止重复污染 prompt。
     */
    private void trimLatestStepDuplicates(List<LlmMessage> promptMemory, AgentContext context) {
        while (!promptMemory.isEmpty()) {
            LlmMessage lastMessage = promptMemory.get(promptMemory.size() - 1);
            if (lastMessage == null || lastMessage.getRole() != LlmMessageRole.TOOL) {
                break;
            }
            promptMemory.remove(promptMemory.size() - 1);
        }
        if (promptMemory.isEmpty()) {
            return;
        }
        LlmMessage lastMessage = promptMemory.get(promptMemory.size() - 1);
        if (lastMessage != null
                && lastMessage.getRole() == LlmMessageRole.ASSISTANT
                && sameText(lastMessage.getContent(), context.getLastThought())) {
            promptMemory.remove(promptMemory.size() - 1);
        }
    }

    /**
     * task/query 已经在任务区显式注入，等价的 USER memory 就不再重复展开。
     */
    private boolean shouldKeepInPromptMemory(LlmMessage message, AgentContext context) {
        if (message == null || !StringUtils.hasText(message.getContent())) {
            return false;
        }
        if (message.getRole() == LlmMessageRole.USER
                && (sameText(message.getContent(), context.getTask())
                || sameText(message.getContent(), context.getQuery()))) {
            return false;
        }
        return true;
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

    private ToolInvokeRequest toInvokeRequest(ToolCall toolCall, AgentContext context, int dispatchOrder) {
        return ToolInvokeRequest.builder()
                .toolName(toolCall.getFunction().getName())
                .toolCallId(toolCall.getId())
                .arguments(parseArguments(toolCall.getFunction().getArguments()))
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

    private Map<String, Object> parseArguments(String arguments) {
        if (!StringUtils.hasText(arguments)) {
            return Map.of();
        }
        try {
            return JSON.parseObject(arguments, new TypeReference<Map<String, Object>>() {
            });
        } catch (Exception e) {
            log.warn("parse tool arguments failed, fallback to empty map. arguments={}", arguments, e);
            return Map.of();
        }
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

    /**
     * ReAct 当前采用“单一 prompt 注入入口”，避免再把 raw memory 以消息数组重复传给模型。
     */
    private List<LlmMessage> buildToolAskMessages(String prompt) {
        return List.of(LlmMessage.builder()
                .role(LlmMessageRole.SYSTEM)
                .content(prompt)
                .build());
    }

    private String buildToolResponseContent(ToolExecutionResult executionResult) {
        return resolveToolObservation(executionResult);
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
        attributes.put("scene", scene);
        putIfPresent(attributes, "agentId", context.getAttribute("agentId"));
        putIfPresent(attributes, "runId", context.getAttribute("runId"));
        attributes.put("requestId", context.getRequestId());
        attributes.put("sessionId", context.getSessionId());
        attributes.put("traceId", StringUtils.hasText(context.getTraceId()) ? context.getTraceId() : context.getRequestId());
        attributes.put("step", context.getCurrentStep());
        return attributes;
    }

    private String shorten(String text) {
        if (text == null) {
            return "";
        }
        String normalized = text.replace('\n', ' ').replace('\r', ' ').trim();
        if (normalized.length() <= 200) {
            return normalized;
        }
        return normalized.substring(0, 200) + "...";
    }

    private void putIfPresent(Map<String, Object> target, String key, Object value) {
        if (value != null) {
            target.put(key, value);
        }
    }

    private boolean isFirstRound(AgentContext context) {
        return context.getCurrentStep() == null || context.getCurrentStep() <= 1;
    }

    private boolean sameText(String left, String right) {
        return normalizeText(left).equals(normalizeText(right));
    }

    private String normalizeText(String value) {
        return value == null ? "" : value.trim().replace("\r", "");
    }

}
