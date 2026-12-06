package com.flocier.domain.agent.runtime.llm.toolask;

import com.flocier.domain.agent.runtime.LlmRuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.llm.LlmCallCancellation;
import com.flocier.domain.agent.runtime.llm.LlmReasoningExtractor;
import com.flocier.domain.agent.runtime.llm.LlmStreamAggregator;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Slf4j
@Component
@RequiredArgsConstructor
public class ToolAskExecutor {

    private final LlmRuntimeDependencies llmRuntimeDependencies;
    private final LedgerFactService ledgerFactService;

    public ToolAskResponse execute(ToolAskRequest request) {
        return execute(request, null);
    }

    public ToolAskResponse execute(ToolAskRequest request, RunCancellationToken cancellationToken) {
        ToolAskRequest validated = validateAndReturn(request);
        RunCancellationToken effectiveToken = cancellationToken != null
                ? cancellationToken : validated.getCancellationToken();
        ToolAskRequest effectiveRequest = enrichLlmCallId(validated);

        LlmResolvedModel resolvedModel = llmRuntimeDependencies.settingsRegistry().resolve(effectiveRequest.getModel());
        OpenAiChatModel chatModel = llmRuntimeDependencies.modelResolver().resolve(resolvedModel);
        log.info("execute toolAsk, modelAlias={}, model={}, toolCount={}, step={}/{}",
                resolvedModel.getAlias(),
                resolvedModel.getConfig().getModel(),
                effectiveRequest.getToolDefinitions() == null ? 0 : effectiveRequest.getToolDefinitions().size(),
                effectiveRequest.getCurrentStep(),
                effectiveRequest.getMaxStep());
        Prompt prompt = new Prompt(
                llmRuntimeDependencies.messageConverter().toSpringMessages(effectiveRequest.getMessages()),
                llmRuntimeDependencies.chatOptionsFactory().buildToolCallOptions(resolvedModel, effectiveRequest)
        );

        ChatResponse response;
        try {
            response = streamOrFallback(chatModel, prompt, resolvedModel.getConfig().getModel(),
                    effectiveRequest.getCurrentStep(), resolvedModel.getConfig().getTimeoutSeconds(),
                    effectiveToken);
        } catch (RuntimeException failure) {
            if (com.flocier.domain.agent.runtime.llm.LlmTimeoutException.isTimeout(failure)) {
                throw new com.flocier.domain.agent.runtime.llm.LlmTimeoutException("LLM 调用超时", failure);
            }
            throw failure;
        }
        ToolAskResponse mapped = mapResponse(resolvedModel, response);
        log.info("toolAsk completed, finishReason={}, completed={}, toolCalls={}",
                mapped.getFinishReason(),
                mapped.isCompleted(),
                mapped.getToolCalls() == null ? 0 : mapped.getToolCalls().size());
        if (mapped.getToolCalls() != null && !mapped.getToolCalls().isEmpty()) {
            for (ToolCall toolCall : mapped.getToolCalls()) {
                if (toolCall == null || toolCall.getFunction() == null) {
                    continue;
                }
                log.info("toolAsk toolCall, id={}, type={}, name={}",
                        toolCall.getId(),
                        toolCall.getType(),
                        toolCall.getFunction().getName());
            }
        }
        LlmInvocationLedgerEntity invocation = ledgerFactService.recordToolAsk(effectiveRequest, mapped);
        if (invocation != null) {
            mapped.getMetadata().put("ledgerLlmInvocationId", invocation.getLlmInvocationId());
        }
        return mapped;
    }

    /**
     * 流式聚合；只有正文/tool_calls/reasoning 都没有时才回退一次非流式。
     * 单独成方法便于验证“finish-only 流必须触发回退”。
     */
    static ChatResponse streamOrFallback(OpenAiChatModel chatModel, Prompt prompt, String modelName,
                                         int step, Integer timeoutSeconds, RunCancellationToken token) {
        ChatResponse response = LlmStreamAggregator.aggregate(chatModel.stream(prompt), timeoutSeconds, token);
        if (LlmStreamAggregator.hasPayload(response)) {
            return response;
        }
        // 空流回退：部分网关首次流式返回空载荷，按 master 约定重试一次非流式。
        log.warn("toolAsk stream empty, retry non-stream, model={}, step={}", modelName, step);
        return LlmCallCancellation.call(token, () -> chatModel.call(prompt));
    }

    private ToolAskRequest validateAndReturn(ToolAskRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("ToolAskRequest must not be null");
        }
        return request;
    }

    /**
     * toolAsk 属于真正的 LLM 决策调用，必须有独立 llmCallId 才能保证账本步级轨迹完整。
     */
    private ToolAskRequest enrichLlmCallId(ToolAskRequest request) {
        Map<String, Object> attributes = request.getAttributes() == null
                ? new LinkedHashMap<>()
                : new LinkedHashMap<>(request.getAttributes());
        attributes.putIfAbsent("llmCallId", UUID.randomUUID().toString());
        return ToolAskRequest.builder()
                .model(request.getModel())
                .messages(request.getMessages())
                .temperature(request.getTemperature())
                .maxTokens(request.getMaxTokens())
                .toolDescriptionText(request.getToolDescriptionText())
                .toolDefinitions(request.getToolDefinitions())
                .currentStep(request.getCurrentStep())
                .maxStep(request.getMaxStep())
                .cancellationToken(request.getCancellationToken())
                .attributes(attributes)
                .build();
    }

    private ToolAskResponse mapResponse(LlmResolvedModel resolvedModel, ChatResponse response) {
        Generation generation = response == null ? null : response.getResult();
        AssistantMessage output = generation == null ? null : generation.getOutput();
        String rawText = output == null ? null : output.getText();
        Map<String, Object> assistantMetadata = output == null ? Map.of() : output.getMetadata();
        LlmReasoningExtractor.Extraction extraction = LlmReasoningExtractor.extract(rawText, assistantMetadata);
        // 只记录字段名与长度，便于定位网关是否真的返回 reasoning；不记录正文。
        log.debug("toolAsk reasoning, length={}, metadataKeys={}",
                extraction.reasoning() == null ? 0 : extraction.reasoning().length(),
                assistantMetadata.keySet());

        Map<String, Object> metadata = new LinkedHashMap<>();
        if (response != null && response.getMetadata() != null) {
            metadata.put("id", response.getMetadata().getId());
            metadata.put("model", response.getMetadata().getModel());
            metadata.put("rateLimit", response.getMetadata().getRateLimit());
        }

        List<ToolCall> toolCalls = new ArrayList<>();
        if (output != null && output.getToolCalls() != null) {
            for (AssistantMessage.ToolCall toolCall : output.getToolCalls()) {
                if (toolCall == null) {
                    continue;
                }
                toolCalls.add(ToolCall.builder()
                        .id(toolCall.id())
                        .type(toolCall.type())
                        .function(ToolCall.Function.builder()
                                .name(toolCall.name())
                                .arguments(normalizeArguments(toolCall.arguments()))
                                .build())
                        .build());
            }
        }

        String finishReason = generation == null || generation.getMetadata() == null
                ? null
                : generation.getMetadata().getFinishReason();

        return ToolAskResponse.builder()
                .completed(toolCalls.isEmpty())
                .finishReason(finishReason)
                .thought(extraction.text())
                .reasoning(extraction.reasoning())
                .toolCalls(toolCalls)
                .rawResponse(rawText)
                .model(response != null && response.getMetadata() != null && response.getMetadata().getModel() != null
                        ? response.getMetadata().getModel()
                        : resolvedModel.getConfig().getModel())
                .provider(resolvedModel.getConfig().getProvider())
                .usage(llmRuntimeDependencies.responseMapper().mapUsage(response == null || response.getMetadata() == null
                        ? null
                        : response.getMetadata().getUsage()))
                .metadata(metadata)
                .build();
    }

    private String normalizeArguments(String arguments) {
        if (arguments == null || arguments.isBlank()) {
            return "{}";
        }
        return arguments.trim();
    }

}
