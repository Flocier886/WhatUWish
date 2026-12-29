package com.flocier.domain.agent.runtime.llm.toolask;

import com.flocier.domain.agent.runtime.LlmRuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.AgentRunMode;
import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.llm.LlmCallCancellation;
import com.flocier.domain.agent.runtime.llm.LlmReasoningExtractor;
import com.flocier.domain.agent.runtime.llm.LlmSettings;
import com.flocier.domain.agent.runtime.llm.LlmStreamAggregator;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.event.LlmRetryPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.llm.retry.LlmCallRetrier;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureClassification;
import com.flocier.domain.agent.runtime.llm.retry.LlmRetryPolicy;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import lombok.extern.slf4j.Slf4j;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

@Slf4j
@Component
public class ToolAskExecutor {

    private final LlmRuntimeDependencies llmRuntimeDependencies;
    private final LedgerFactService ledgerFactService;
    private final RuntimeEventPublisher runtimeEventPublisher;

    /** 保留直接构造测试与旧调用；无 live 发布器时退化为 noop。 */
    public ToolAskExecutor(LlmRuntimeDependencies llmRuntimeDependencies, LedgerFactService ledgerFactService) {
        this(llmRuntimeDependencies, ledgerFactService, RuntimeEventPublisher.noop());
    }

    @Autowired
    public ToolAskExecutor(LlmRuntimeDependencies llmRuntimeDependencies, LedgerFactService ledgerFactService,
                           RuntimeEventPublisher runtimeEventPublisher) {
        this.llmRuntimeDependencies = llmRuntimeDependencies;
        this.ledgerFactService = ledgerFactService;
        this.runtimeEventPublisher = runtimeEventPublisher == null
                ? RuntimeEventPublisher.noop() : runtimeEventPublisher;
    }

    public ToolAskResponse execute(ToolAskRequest request) {
        return execute(request, null);
    }

    public ToolAskResponse execute(ToolAskRequest request, RunCancellationToken cancellationToken) {
        ToolAskRequest validated = validateAndReturn(request);
        RunCancellationToken effectiveToken = cancellationToken != null
                ? cancellationToken : validated.getCancellationToken();
        ToolAskRequest effectiveRequest = enrichLlmCallId(validated);

        LlmSettings settings = llmRuntimeDependencies.settingsRegistry().settings();
        LlmRetryPolicy retryPolicy = LlmRetryPolicy.from(settings.getBehavior());
        LlmResolvedModel primary = llmRuntimeDependencies.settingsRegistry().resolve(effectiveRequest.getModel());
        List<LlmResolvedModel> candidates = LlmCallRetrier.candidates(
                llmRuntimeDependencies.settingsRegistry(), primary, settings.getBehavior());

        // Live 增量（正文/思考/工具参数）只在流式成功时发布；回退轮不伪造 delta，失败/取消不 flush。
        LlmStreamDeltaPublisher deltaPublisher = createDeltaPublisher(effectiveRequest);
        AtomicBoolean attemptPublishedDelta = new AtomicBoolean(false);
        AtomicBoolean attempted = new AtomicBoolean(false);
        Instant startedAt = Instant.now();

        LlmCallRetrier.Outcome<ChatResponse> outcome;
        try {
            outcome = LlmCallRetrier.execute(
                    "toolAsk",
                    candidates,
                    retryPolicy,
                    effectiveToken,
                    (model, attempt) -> {
                        // 每次尝试重新判定：本 attempt 一旦产生 delta，后续失败不得重试/切模型。
                        attempted.set(true);
                        attemptPublishedDelta.set(false);
                        OpenAiChatModel chatModel = llmRuntimeDependencies.modelResolver().resolve(model);
                        Prompt prompt = new Prompt(
                                llmRuntimeDependencies.messageConverter().toSpringMessages(effectiveRequest.getMessages()),
                                llmRuntimeDependencies.chatOptionsFactory().buildToolCallOptions(model, effectiveRequest));
                        return streamOrFallback(chatModel, prompt, model.getConfig().getModel(),
                                effectiveRequest.getCurrentStep(), model.getConfig().getTimeoutSeconds(),
                                effectiveToken, delta -> {
                                    // 任一通道（正文/思考/工具参数）出现增量即禁止重试/切模型。
                                    attemptPublishedDelta.set(true);
                                    if (deltaPublisher != null) {
                                        deltaPublisher.accept(delta);
                                    }
                                });
                    },
                    // 流式语义：已发布 delta 的 attempt 失败即按失败收口，避免重复旁白/LLM_RESPONSE/账本。
                    () -> !attemptPublishedDelta.get(),
                    (label, model, attempt, maxAttempts, delayMs, classification) ->
                            publishRetry(effectiveRequest, model, attempt, maxAttempts, delayMs, classification));
        } catch (RuntimeException failure) {
            if (attempted.get()) {
                Instant failedAt = Instant.now();
                ledgerFactService.recordToolAskFailure(
                        withTiming(effectiveRequest, startedAt, failedAt), failure);
            }
            throw failure;
        }

        ChatResponse response = outcome.value();
        LlmResolvedModel resolvedModel = outcome.model();
        log.info("execute toolAsk, modelAlias={}, model={}, toolCount={}, step={}/{}, attempts={}",
                resolvedModel.getAlias(),
                resolvedModel.getConfig().getModel(),
                effectiveRequest.getToolDefinitions() == null ? 0 : effectiveRequest.getToolDefinitions().size(),
                effectiveRequest.getCurrentStep(),
                effectiveRequest.getMaxStep(),
                outcome.attemptsOnModel());
        if (deltaPublisher != null) {
            // 必须早于 recordToolAsk 里发布的最终 LLM_REASONING / LLM_RESPONSE。
            deltaPublisher.flush();
        }
        ToolAskResponse mapped = mapResponse(resolvedModel, response);
        Instant finishedAt = Instant.now();
        // T-20261229-513：每步只记录长度/计数等元数据，不记录正文、reasoning 原文、工具参数或凭据。
        log.info("toolAsk completed, stepNo={}, model={}, scene={}, finishReason={}, completed={}, "
                        + "toolCallCount={}, contentLength={}, reasoningLength={}, durationMs={}",
                effectiveRequest.getCurrentStep(),
                resolvedModel.getConfig().getModel(),
                sceneOf(effectiveRequest),
                mapped.getFinishReason(),
                mapped.isCompleted(),
                mapped.getToolCalls() == null ? 0 : mapped.getToolCalls().size(),
                lengthOf(mapped.getThought()),
                lengthOf(mapped.getReasoning()),
                Duration.between(startedAt, finishedAt).toMillis());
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
        LlmInvocationLedgerEntity invocation = ledgerFactService.recordToolAsk(
                withTiming(effectiveRequest, startedAt, finishedAt), mapped);
        if (invocation != null) {
            mapped.getMetadata().put("ledgerLlmInvocationId", invocation.getLlmInvocationId());
        }
        return mapped;
    }

    /** 真实 start/finish 通过 attributes 交给账本，计算 latency 时不再用 now=now。 */
    private ToolAskRequest withTiming(ToolAskRequest request, Instant startedAt, Instant finishedAt) {
        Map<String, Object> attributes = request.getAttributes() == null
                ? new LinkedHashMap<>() : new LinkedHashMap<>(request.getAttributes());
        attributes.put(com.flocier.domain.agent.ledger.service.LedgerRecordingService.ATTR_LEDGER_STARTED_AT,
                startedAt.toString());
        attributes.put(com.flocier.domain.agent.ledger.service.LedgerRecordingService.ATTR_LEDGER_FINISHED_AT,
                finishedAt.toString());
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

    /** LLM_RETRY 只做展示，失败不得改变重试语义。 */
    private void publishRetry(ToolAskRequest request, LlmResolvedModel model, int attempt, int maxAttempts,
                              long delayMs, LlmFailureClassification classification) {
        Map<String, Object> attributes = request.getAttributes() == null ? Map.of() : request.getAttributes();
        RuntimeEventDraft draft = new RuntimeEventDraft(
                RuntimeEventType.LLM_RETRY,
                Instant.now(),
                stringValue(attributes.get("sessionId")),
                stringValue(attributes.get("runId")),
                stringValue(attributes.get("requestId")),
                stringValue(attributes.get("agentId")),
                new LlmRetryPayload(attempt, maxAttempts, delayMs,
                        classification == null || classification.code() == null
                                ? null : classification.code().code(),
                        model == null ? null : model.getAlias()));
        if (!draft.hasRequiredIdentity()) {
            return;
        }
        try {
            runtimeEventPublisher.publish(draft);
        } catch (RuntimeException publishFailure) {
            log.warn("LLM retry event publish failed, runId={}, errorType={}",
                    stringValue(attributes.get("runId")), publishFailure.getClass().getSimpleName());
        }
    }

    /**
     * 流式聚合；只有正文/tool_calls/reasoning 都没有时才回退一次非流式。
     * 单独成方法便于验证“finish-only 流必须触发回退”。
     */
    static ChatResponse streamOrFallback(OpenAiChatModel chatModel, Prompt prompt, String modelName,
                                         int step, Integer timeoutSeconds, RunCancellationToken token) {
        return streamOrFallback(chatModel, prompt, modelName, step, timeoutSeconds, token, null);
    }

    static ChatResponse streamOrFallback(OpenAiChatModel chatModel, Prompt prompt, String modelName,
                                         int step, Integer timeoutSeconds, RunCancellationToken token,
                                         Consumer<LlmStreamAggregator.Delta> onDelta) {
        ChatResponse response = LlmStreamAggregator.aggregate(chatModel.stream(prompt), timeoutSeconds, token, onDelta);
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
    static ToolAskRequest enrichLlmCallId(ToolAskRequest request) {
        Map<String, Object> attributes = request.getAttributes() == null
                ? new LinkedHashMap<>()
                : new LinkedHashMap<>(request.getAttributes());
        attributes.putIfAbsent("llmCallId", UUID.randomUUID().toString());
        // T-11：流式 delta 与最终 LLM_RESPONSE/LLM_REASONING 必须共用同一个身份。
        // 预分配后由 LedgerRecordingService 优先采用，保证最终事件 ID 与 delta 一致。
        attributes.putIfAbsent("llmInvocationId", UUID.randomUUID().toString());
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

    /**
     * review 模式不产生主链事件；身份不完整时也不构造发布器，避免生成无法归属的草稿。
     */
    private LlmStreamDeltaPublisher createDeltaPublisher(ToolAskRequest request) {
        Map<String, Object> attributes = request.getAttributes();
        if (attributes == null || AgentRunMode.isReview(attributes)) {
            return null;
        }
        String llmInvocationId = stringValue(attributes.get("llmInvocationId"));
        if (!StringUtils.hasText(llmInvocationId)) {
            return null;
        }
        return new LlmStreamDeltaPublisher(
                llmInvocationId,
                request.getCurrentStep(),
                stringValue(attributes.get("sessionId")),
                stringValue(attributes.get("runId")),
                stringValue(attributes.get("requestId")),
                stringValue(attributes.get("agentId")),
                runtimeEventPublisher);
    }

    private String stringValue(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private static int lengthOf(String value) {
        return value == null ? 0 : value.length();
    }

    private static String sceneOf(ToolAskRequest request) {
        Map<String, Object> attributes = request.getAttributes();
        if (attributes == null) {
            return null;
        }
        Object scene = attributes.get("scene");
        return scene == null ? null : String.valueOf(scene);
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
            if (response.getMetadata().containsKey("system-fingerprint")) {
                Object fingerprint = response.getMetadata().get("system-fingerprint");
                if (fingerprint != null && StringUtils.hasText(String.valueOf(fingerprint))) {
                    metadata.put("systemFingerprint", String.valueOf(fingerprint));
                }
            }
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
                .usage(llmRuntimeDependencies.responseMapper().mapUsage(
                        response == null || response.getMetadata() == null ? null : response.getMetadata().getUsage(),
                        resolvedModel))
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
