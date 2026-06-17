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
import java.util.List;
import java.util.Map;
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
        if (StringUtils.hasText(context.getTask()) && context.getMemory().isEmpty()) {
            context.appendMemory(LlmMessage.builder()
                    .role(LlmMessageRole.USER)
                    .content(context.getTask())
                    .build());
        }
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
                .messages(buildToolAskMessages(context, prompt))
                .attributes(buildLedgerAttributes(context, "react_tool_ask"))
                .build());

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

        for (ToolCall toolCall : thinkResult.getToolCalls()) {
            if (toolCall == null || toolCall.getFunction() == null) {
                continue;
            }
            ToolInvokeRequest invokeRequest = toInvokeRequest(toolCall, context);
            log.info("react act invoke, requestId={}, step={}, toolName={}, toolCallId={}, arguments={}",
                    context.getRequestId(),
                    context.getCurrentStep(),
                    toolCall.getFunction().getName(),
                    toolCall.getId(),
                    toolCall.getFunction().getArguments());
            ToolExecutionResult executionResult = toolRunner.run(toolCollection, invokeRequest, context);
            context.appendToolExecutionResult(executionResult);
            context.appendMemory(LlmMessage.builder()
                    .role(LlmMessageRole.TOOL)
                    .toolCallId(toolCall.getId())
                    .content(buildToolResponseContent(executionResult))
                    .build());

            if (!observation.isEmpty()) {
                observation.append("\n");
            }
            observation.append(executionResult.getToolName()).append(": ")
                    .append(executionResult.isSuccess() ? safe(executionResult.getOutputText()) : safe(executionResult.getErrorMessage()));
            trace(context).add("step " + context.getCurrentStep() + " act: " + executionResult.getToolName());
            log.info("react act result, requestId={}, step={}, toolName={}, success={}, output={}",
                    context.getRequestId(),
                    context.getCurrentStep(),
                    executionResult.getToolName(),
                    executionResult.isSuccess(),
                    shorten(executionResult.isSuccess() ? safe(executionResult.getOutputText()) : safe(executionResult.getErrorMessage())));
            emit(context, "tool", executionResult);
        }

        context.setLastObservation(observation.toString());
        log.info("react act completed, requestId={}, step={}, observation={}",
                context.getRequestId(),
                context.getCurrentStep(),
                shorten(context.getLastObservation()));
        emit(context, "status", "react act step " + context.getCurrentStep() + " completed");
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
        boolean firstRound = context.getCurrentStep() == null || context.getCurrentStep() <= 1;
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
        variables.put("memory", memoryAsText(context));
        variables.put("last_thought", safe(context.getLastThought()));
        variables.put("last_observation", safe(context.getLastObservation()));
        String prompt = promptTemplateRenderer.render(template, variables);
        if (!StringUtils.hasText(context.getMemoryPrompt())) {
            return prompt;
        }
        if (template != null && template.contains("{{memory_prompt}}")) {
            return prompt;
        }
        return prompt + "\n\n【账本记忆注入】\n" + context.getMemoryPrompt().trim();
    }

    @SuppressWarnings("unchecked")
    private List<String> trace(AgentContext context) {
        return context.getAttribute(REACT_TRACE_KEY);
    }

    private String memoryAsText(AgentContext context) {
        return context.getMemory().stream()
                .map(message -> "[" + message.getRole() + "] " + safe(message.getContent()))
                .collect(Collectors.joining("\n"));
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

    private ToolInvokeRequest toInvokeRequest(ToolCall toolCall, AgentContext context) {
        return ToolInvokeRequest.builder()
                .toolName(toolCall.getFunction().getName())
                .toolCallId(toolCall.getId())
                .arguments(parseArguments(toolCall.getFunction().getArguments()))
                .requestId(context.getRequestId())
                .sessionId(context.getSessionId())
                .step(context.getCurrentStep())
                .build();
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

    private List<LlmMessage> buildToolAskMessages(AgentContext context, String prompt) {
        List<LlmMessage> messages = new ArrayList<>(context.getMemory());
        messages.add(LlmMessage.builder()
                .role(LlmMessageRole.SYSTEM)
                .content(prompt)
                .build());
        return messages;
    }

    private String buildToolResponseContent(ToolExecutionResult executionResult) {
        if (executionResult.isSuccess()) {
            return safe(executionResult.getOutputText());
        }
        return safe(executionResult.getErrorMessage());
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
}
