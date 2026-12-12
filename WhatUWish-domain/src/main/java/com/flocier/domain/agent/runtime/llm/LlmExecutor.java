package com.flocier.domain.agent.runtime.llm;

import com.flocier.domain.agent.runtime.LlmRuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.event.LlmRetryPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.llm.retry.LlmCallRetrier;
import com.flocier.domain.agent.runtime.llm.retry.LlmFailureClassification;
import com.flocier.domain.agent.runtime.llm.retry.LlmRetryPolicy;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 新 LLM 运行时的执行入口。
 *
 * <p>对瞬态失败（超时、429、5xx、连接中断）做有界重试与退避；主模型耗尽后，
 * 若配置了备用模型链且 {@code behavior.enableFallback=true}，按顺序切换。
 * 重试/降级编排由 {@link LlmCallRetrier} 统一实现，与 ReAct 主路径 {@code ToolAskExecutor} 共用。
 * 最终失败只抛稳定错误码 + 中文文案。</p>
 */
@Slf4j
@Component
public class LlmExecutor {

    private final LlmRuntimeDependencies llmRuntimeDependencies;
    private final LedgerFactService ledgerFactService;
    private final RuntimeEventPublisher runtimeEventPublisher;

    /** 保留直接构造测试与旧调用；无 live 发布器时退化为 noop。 */
    public LlmExecutor(LlmRuntimeDependencies llmRuntimeDependencies, LedgerFactService ledgerFactService) {
        this(llmRuntimeDependencies, ledgerFactService, RuntimeEventPublisher.noop());
    }

    @Autowired
    public LlmExecutor(LlmRuntimeDependencies llmRuntimeDependencies, LedgerFactService ledgerFactService,
                       RuntimeEventPublisher runtimeEventPublisher) {
        this.llmRuntimeDependencies = llmRuntimeDependencies;
        this.ledgerFactService = ledgerFactService;
        this.runtimeEventPublisher = runtimeEventPublisher == null
                ? RuntimeEventPublisher.noop() : runtimeEventPublisher;
    }

    public LlmResponse call(LlmRequest request) {
        return call(request, null);
    }

    public LlmResponse call(LlmRequest request, RunCancellationToken cancellationToken) {
        LlmRequest validated = validateAndReturn(request);
        RunCancellationToken effectiveToken = cancellationToken != null
                ? cancellationToken : validated.getCancellationToken();
        LlmSettings settings = llmRuntimeDependencies.settingsRegistry().settings();
        LlmRetryPolicy retryPolicy = LlmRetryPolicy.from(settings.getBehavior());
        LlmResolvedModel primary = llmRuntimeDependencies.settingsRegistry().resolve(validated.getModel());
        List<LlmResolvedModel> candidates = LlmCallRetrier.candidates(
                llmRuntimeDependencies.settingsRegistry(), primary, settings.getBehavior());

        // 一次逻辑调用使用稳定 llmCallId；每次真实尝试仍由 retrier 记录 attempt 序号。
        LlmRequest effectiveRequest = enrichLlmCallId(validated);
        Instant startedAt = Instant.now();
        AtomicBoolean attempted = new AtomicBoolean(false);
        LlmCallRetrier.Outcome<LlmResponse> outcome;
        try {
            outcome = LlmCallRetrier.execute(
                    "llm",
                    candidates,
                    retryPolicy,
                    effectiveToken,
                    (model, attempt) -> {
                        attempted.set(true);
                        return executeOnce(effectiveRequest, model, effectiveToken);
                    },
                    // 非流式入口不发布 delta，任何失败都可以安全重试。
                    () -> true,
                    (label, model, attempt, maxAttempts, delayMs, classification) ->
                            publishRetry(effectiveRequest, model, attempt, maxAttempts, delayMs, classification));
        } catch (RuntimeException failure) {
            if (attempted.get()) {
                ledgerFactService.recordLlmFailure(
                        withTiming(effectiveRequest, startedAt, Instant.now()), failure);
            }
            throw failure;
        }
        // 账本只在失败/成功后写一次，不随重试重复。
        return recordInvocation(withTiming(effectiveRequest, startedAt, Instant.now()), outcome.value());
    }

    /** 真实 start/finish 通过 attributes 交给账本，计算 latency 时不再用 now=now。 */
    private LlmRequest withTiming(LlmRequest request, Instant startedAt, Instant finishedAt) {
        Map<String, Object> attributes = request.getAttributes() == null
                ? new LinkedHashMap<>() : new LinkedHashMap<>(request.getAttributes());
        attributes.put(com.flocier.domain.agent.ledger.service.LedgerRecordingService.ATTR_LEDGER_STARTED_AT,
                startedAt.toString());
        attributes.put(com.flocier.domain.agent.ledger.service.LedgerRecordingService.ATTR_LEDGER_FINISHED_AT,
                finishedAt.toString());
        return LlmRequest.builder()
                .model(request.getModel())
                .messages(request.getMessages())
                .temperature(request.getTemperature())
                .maxTokens(request.getMaxTokens())
                .stream(request.getStream())
                .cancellationToken(request.getCancellationToken())
                .attributes(attributes)
                .build();
    }

    /** LLM_RETRY 只做展示，失败不得改变重试语义。 */
    private void publishRetry(LlmRequest request, LlmResolvedModel model, int attempt, int maxAttempts,
                              long delayMs, LlmFailureClassification classification) {
        Map<String, Object> attributes = request.getAttributes() == null ? Map.of() : request.getAttributes();
        RuntimeEventDraft draft = new RuntimeEventDraft(
                RuntimeEventType.LLM_RETRY,
                Instant.now(),
                stringAttribute(attributes, "sessionId"),
                stringAttribute(attributes, "runId"),
                stringAttribute(attributes, "requestId"),
                stringAttribute(attributes, "agentId"),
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
                    stringAttribute(attributes, "runId"), publishFailure.getClass().getSimpleName());
        }
    }

    private String stringAttribute(Map<String, Object> attributes, String key) {
        Object value = attributes == null ? null : attributes.get(key);
        return value == null ? null : String.valueOf(value);
    }

    private LlmResponse executeOnce(LlmRequest request,
                                    LlmResolvedModel resolvedModel,
                                    RunCancellationToken token) {
        OpenAiChatModel chatModel = llmRuntimeDependencies.modelResolver().resolve(resolvedModel);
        OpenAiChatOptions options = llmRuntimeDependencies.chatOptionsFactory().build(resolvedModel, request);
        Prompt prompt = new Prompt(
                llmRuntimeDependencies.messageConverter().toSpringMessages(request.getMessages()),
                options
        );

        log.info("llm call start, modelAlias={}, model={}, requestId={}, sessionId={}, traceId={}, runId={}, scene={}, messageCount={}",
                resolvedModel.getAlias(),
                resolvedModel.getConfig().getModel(),
                attr(request, "requestId"),
                attr(request, "sessionId"),
                attr(request, "traceId"),
                attr(request, "runId"),
                attr(request, "scene"),
                request.getMessages() == null ? 0 : request.getMessages().size());

        ChatResponse chatResponse = LlmCallCancellation.call(token, () -> chatModel.call(prompt));
        LlmResponse response = llmRuntimeDependencies.responseMapper()
                .map(resolvedModel, chatResponse, llmRuntimeDependencies.settingsRegistry().settings().getBehavior());

        log.info("llm call finished, modelAlias={}, model={}, requestId={}, traceId={}, runId={}, finishReason={}, totalTokens={}, responseLength={}",
                resolvedModel.getAlias(),
                resolvedModel.getConfig().getModel(),
                attr(request, "requestId"),
                attr(request, "traceId"),
                attr(request, "runId"),
                response == null ? null : response.getFinishReason(),
                response == null || response.getUsage() == null ? null : response.getUsage().getTotalTokens(),
                response == null || response.getText() == null ? 0 : response.getText().length());
        return response;
    }

    private LlmResponse recordInvocation(LlmRequest request, LlmResponse response) {
        LlmInvocationLedgerEntity invocation = ledgerFactService.recordLlmCall(request, response);
        if (response != null && invocation != null) {
            response.getMetadata().put("ledgerLlmInvocationId", invocation.getLlmInvocationId());
        }
        return response;
    }

    private Object attr(LlmRequest request, String key) {
        if (request == null || request.getAttributes() == null) {
            return null;
        }
        return request.getAttributes().get(key);
    }

    private LlmRequest validateAndReturn(LlmRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("LlmRequest must not be null");
        }
        if (Boolean.TRUE.equals(request.getStream())) {
            throw new UnsupportedOperationException("Streaming is not implemented in phase 1 LLM runtime");
        }
        return request;
    }

    /**
     * 为每一次真实 LLM 调用补齐唯一 llmCallId，避免同一步多次调用在 ledger 中被错误折叠。
     */
    private LlmRequest enrichLlmCallId(LlmRequest request) {
        Map<String, Object> attributes = request.getAttributes() == null
                ? new LinkedHashMap<>()
                : new LinkedHashMap<>(request.getAttributes());
        attributes.putIfAbsent("llmCallId", UUID.randomUUID().toString());
        return LlmRequest.builder()
                .model(request.getModel())
                .messages(request.getMessages())
                .temperature(request.getTemperature())
                .maxTokens(request.getMaxTokens())
                .stream(request.getStream())
                .cancellationToken(request.getCancellationToken())
                .attributes(attributes)
                .build();
    }
}
