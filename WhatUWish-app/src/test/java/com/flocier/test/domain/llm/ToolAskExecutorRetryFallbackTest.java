package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.LlmRuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.agent.RunCancelledException;
import com.flocier.domain.agent.runtime.event.LlmStreamDeltaPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.llm.DomainMessageConverter;
import com.flocier.domain.agent.runtime.llm.LlmBehaviorConfig;
import com.flocier.domain.agent.runtime.llm.LlmCallException;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmModelResolver;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.LlmResponseMapper;
import com.flocier.domain.agent.runtime.llm.LlmSettings;
import com.flocier.domain.agent.runtime.llm.LlmSettingsRegistry;
import com.flocier.domain.agent.runtime.llm.OpenAiChatOptionsFactory;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskExecutor;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.metadata.ChatGenerationMetadata;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.web.client.ResourceAccessException;
import reactor.core.publisher.Flux;

import java.net.http.HttpTimeoutException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.fail;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * CUTE-D01：ReAct 主路径 {@link ToolAskExecutor} 的有界重试与模型降级。
 *
 * <p>流式语义：attempt 一旦发布过 delta 就按失败收口，不重试、不切模型；
 * 只有在任何 delta 之前失败才重试。这样不会出现重复旁白、重复 LLM_RESPONSE 或重复账本。</p>
 */
public class ToolAskExecutorRetryFallbackTest {

    @Test
    public void shouldRetry429BeforeAnyDeltaThenSucceedAndRecordOnce() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        when(primary.stream(any(Prompt.class)))
                .thenThrow(new LlmFailureClassifierTest.StatusFailure(429))
                .thenReturn(Flux.just(response("429 后成功")));
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);

        ToolAskResponse result = executor(singleModelSettings(behavior(2, false)), primary, primary, ledger, noopPublisher())
                .execute(request());

        assertEquals("429 后成功", result.getThought());
        verify(primary, times(2)).stream(any(Prompt.class));
        verify(ledger, times(1)).recordToolAsk(any(), any());
    }

    @Test
    public void shouldRetry500BeforeAnyDeltaThenSucceedAndRecordOnce() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        when(primary.stream(any(Prompt.class)))
                .thenThrow(new LlmFailureClassifierTest.StatusFailure(500))
                .thenReturn(Flux.just(response("500 后成功")));
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);

        ToolAskResponse result = executor(singleModelSettings(behavior(2, false)), primary, primary, ledger, noopPublisher())
                .execute(request());

        assertEquals("500 后成功", result.getThought());
        verify(primary, times(2)).stream(any(Prompt.class));
        verify(ledger, times(1)).recordToolAsk(any(), any());
    }

    @Test
    public void shouldRetryTimeoutBeforeAnyDeltaThenSucceedAndRecordOnce() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        when(primary.stream(any(Prompt.class)))
                .thenThrow(new ResourceAccessException("I/O error",
                        new HttpTimeoutException("request timed out")))
                .thenReturn(Flux.just(response("超时后成功")));
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);

        ToolAskResponse result = executor(singleModelSettings(behavior(2, false)), primary, primary, ledger, noopPublisher())
                .execute(request());

        assertEquals("超时后成功", result.getThought());
        verify(primary, times(2)).stream(any(Prompt.class));
        verify(ledger, times(1)).recordToolAsk(any(), any());
    }

    @Test
    public void shouldNotRetryInvalidRequest400() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        when(primary.stream(any(Prompt.class)))
                .thenThrow(new LlmFailureClassifierTest.StatusFailure(400));
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);

        try {
            executor(singleModelSettings(behavior(2, false)), primary, primary, ledger, noopPublisher())
                    .execute(request());
            fail("400 必须直接失败");
        } catch (LlmCallException failure) {
            assertEquals("LLM_INVALID_REQUEST", failure.getErrorCode());
            assertEquals("大模型请求参数不被支持，请检查模型配置后重试", failure.getUserMessage());
        }
        verify(primary, times(1)).stream(any(Prompt.class));
        verify(ledger, never()).recordToolAsk(any(), any());
    }

    @Test
    public void shouldNotRetryAuthFailure() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        when(primary.stream(any(Prompt.class)))
                .thenThrow(new LlmFailureClassifierTest.StatusFailure(401));

        try {
            executor(singleModelSettings(behavior(2, false)), primary, primary,
                    Mockito.mock(LedgerFactService.class), noopPublisher()).execute(request());
            fail("401 必须直接失败");
        } catch (LlmCallException failure) {
            assertEquals("LLM_AUTH_FAILED", failure.getErrorCode());
            assertEquals("大模型服务鉴权失败，请检查模型密钥配置", failure.getUserMessage());
        }
        verify(primary, times(1)).stream(any(Prompt.class));
    }

    @Test
    public void shouldNotRetryContextOverflow() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        when(primary.stream(any(Prompt.class)))
                .thenThrow(new RuntimeException("This model's maximum context length is 8192 tokens"));

        try {
            executor(singleModelSettings(behavior(2, false)), primary, primary,
                    Mockito.mock(LedgerFactService.class), noopPublisher()).execute(request());
            fail("上下文超限必须直接失败");
        } catch (LlmCallException failure) {
            assertEquals("LLM_CONTEXT_EXCEEDED", failure.getErrorCode());
            assertEquals("对话内容已超出模型可处理的上下文长度，请缩短输入或开启新会话",
                    failure.getUserMessage());
        }
        verify(primary, times(1)).stream(any(Prompt.class));
    }

    @Test
    public void shouldFailClosedAfterDeltaPublishedWithoutRetryOrDuplicateOutput() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        OpenAiChatModel backup = Mockito.mock(OpenAiChatModel.class);
        // 先产生一个 delta，再失败：不得重试、不得切模型、不得写第二次账本。
        when(primary.stream(any(Prompt.class))).thenReturn(Flux.concat(
                Flux.just(response("第一段")),
                Flux.error(new LlmFailureClassifierTest.StatusFailure(503))));
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);
        RuntimeEventPublisher publisher = Mockito.mock(RuntimeEventPublisher.class);

        try {
            executor(settingsWithFallback(behavior(2, true)), primary, backup, ledger, publisher)
                    .execute(requestWithIdentity());
            fail("delta 已发布后失败必须收口");
        } catch (LlmCallException failure) {
            assertEquals("LLM_SERVER_ERROR", failure.getErrorCode());
        }

        verify(primary, times(1)).stream(any(Prompt.class));
        verify(primary, never()).call(any(Prompt.class));
        verify(backup, never()).stream(any(Prompt.class));
        verify(backup, never()).call(any(Prompt.class));
        verify(ledger, never()).recordToolAsk(any(), any());

        ArgumentCaptor<RuntimeEventDraft> drafts = ArgumentCaptor.forClass(RuntimeEventDraft.class);
        verify(publisher, times(1)).publish(drafts.capture());
        RuntimeEventDraft draft = drafts.getValue();
        assertEquals(RuntimeEventType.LLM_STREAM_DELTA, draft.getEventType());
        LlmStreamDeltaPayload payload = (LlmStreamDeltaPayload) draft.getPayload();
        assertEquals("第一段", payload.getText());
    }

    @Test
    public void shouldFallbackToBackupModelAfterPrimaryRetryableFailure() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        OpenAiChatModel backup = Mockito.mock(OpenAiChatModel.class);
        when(primary.stream(any(Prompt.class)))
                .thenThrow(new LlmFailureClassifierTest.StatusFailure(503));
        when(backup.stream(any(Prompt.class)))
                .thenReturn(Flux.just(response("备用模型结果", "backup-model")));
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);

        ToolAskResponse result = executor(settingsWithFallback(behavior(0, true)),
                primary, backup, ledger, noopPublisher()).execute(request());

        assertEquals("备用模型结果", result.getThought());
        assertEquals("backup-model", result.getModel());
        verify(primary, times(1)).stream(any(Prompt.class));
        verify(backup, times(1)).stream(any(Prompt.class));
        verify(ledger, times(1)).recordToolAsk(any(), any());
    }

    @Test
    public void shouldNotCrossModelsWhenFallbackNotConfigured() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        when(primary.stream(any(Prompt.class)))
                .thenThrow(new LlmFailureClassifierTest.StatusFailure(503));

        try {
            executor(singleModelSettings(behavior(0, false)), primary, primary,
                    Mockito.mock(LedgerFactService.class), noopPublisher()).execute(request());
            fail("未配置备用模型时必须直接失败");
        } catch (LlmCallException failure) {
            assertEquals("LLM_SERVER_ERROR", failure.getErrorCode());
        }
        verify(primary, times(1)).stream(any(Prompt.class));
    }

    @Test
    public void shouldStopRetryingWhenTokenCancelledDuringFailure() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        MutableToken token = new MutableToken();
        when(primary.stream(any(Prompt.class))).thenAnswer(invocation -> {
            token.cancel();
            throw new LlmFailureClassifierTest.StatusFailure(429);
        });
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);

        try {
            executor(singleModelSettings(behavior(2, false)), primary, primary, ledger, noopPublisher())
                    .execute(request(), token);
            fail("取消后不得继续重试");
        } catch (RunCancelledException expected) {
            // expected
        }
        verify(primary, times(1)).stream(any(Prompt.class));
        verify(ledger, never()).recordToolAsk(any(), any());
    }

    @Test
    public void shouldNotStartCallWhenTokenAlreadyCancelled() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        MutableToken token = new MutableToken();
        token.cancel();

        try {
            executor(singleModelSettings(behavior(2, false)), primary, primary,
                    Mockito.mock(LedgerFactService.class), noopPublisher()).execute(request(), token);
            fail("已取消的 Run 不应发起 LLM 调用");
        } catch (RunCancelledException expected) {
            // expected
        }
        verify(primary, never()).stream(any(Prompt.class));
        verify(primary, never()).call(any(Prompt.class));
    }

    private ToolAskExecutor executor(LlmSettings settings, OpenAiChatModel primary, OpenAiChatModel backup,
                                     LedgerFactService ledger, RuntimeEventPublisher publisher) {
        LlmModelResolver resolver = Mockito.mock(LlmModelResolver.class);
        when(resolver.resolve(any(LlmResolvedModel.class))).thenAnswer(invocation -> {
            LlmResolvedModel resolved = invocation.getArgument(0);
            return "primary".equals(resolved.getAlias()) ? primary : backup;
        });
        LlmRuntimeDependencies dependencies = new LlmRuntimeDependencies(
                new LlmSettingsRegistry(settings),
                resolver,
                new OpenAiChatOptionsFactory(),
                new DomainMessageConverter(),
                new LlmResponseMapper());
        return new ToolAskExecutor(dependencies, ledger, publisher);
    }

    private RuntimeEventPublisher noopPublisher() {
        return Mockito.mock(RuntimeEventPublisher.class);
    }

    private LlmSettings singleModelSettings(LlmBehaviorConfig behavior) {
        return settings(LlmModelConfig.builder()
                .model("primary-model")
                .baseUrl("https://primary.example.com")
                .build(), null, behavior);
    }

    private LlmSettings settingsWithFallback(LlmBehaviorConfig behavior) {
        return settings(LlmModelConfig.builder()
                .model("primary-model")
                .baseUrl("https://primary.example.com")
                .fallbackModels(List.of("backup"))
                .build(), LlmModelConfig.builder()
                .model("backup-model")
                .baseUrl("https://backup.example.com")
                .build(), behavior);
    }

    private LlmSettings settings(LlmModelConfig primary, LlmModelConfig backup, LlmBehaviorConfig behavior) {
        Map<String, LlmModelConfig> models = new LinkedHashMap<>();
        models.put("primary", primary);
        if (backup != null) {
            models.put("backup", backup);
        }
        return LlmSettings.builder()
                .defaultModel("primary")
                .models(models)
                .behavior(behavior)
                .build();
    }

    private LlmBehaviorConfig behavior(int maxRetries, boolean enableFallback) {
        return LlmBehaviorConfig.builder()
                .extractUsage(false)
                .enableFallback(enableFallback)
                .maxRetries(maxRetries)
                .retryBaseDelayMs(0L)
                .retryBackoffFactor(1.0d)
                .retryMaxDelayMs(0L)
                .retryJitter(false)
                .build();
    }

    private ToolAskRequest request() {
        return requestWithAttributes(Map.of());
    }

    private ToolAskRequest requestWithIdentity() {
        Map<String, Object> attributes = new LinkedHashMap<>();
        attributes.put("llmInvocationId", "inv-toolask-retry");
        attributes.put("sessionId", "session-toolask-retry");
        attributes.put("runId", "run-toolask-retry");
        attributes.put("requestId", "request-toolask-retry");
        attributes.put("agentId", "agent-toolask-retry");
        return requestWithAttributes(attributes);
    }

    private ToolAskRequest requestWithAttributes(Map<String, Object> attributes) {
        return ToolAskRequest.builder()
                .messages(List.of(LlmMessage.builder()
                        .role(LlmMessageRole.USER)
                        .content("toolAsk retry test")
                        .build()))
                .toolDefinitions(Map.of())
                .currentStep(1)
                .maxStep(5)
                .attributes(new LinkedHashMap<>(attributes))
                .build();
    }

    private ChatResponse response(String text) {
        return response(text, "primary-model");
    }

    private ChatResponse response(String text, String model) {
        Generation generation = new Generation(
                new AssistantMessage(text),
                ChatGenerationMetadata.builder().finishReason("stop").build());
        return new ChatResponse(List.of(generation),
                org.springframework.ai.chat.metadata.ChatResponseMetadata.builder()
                        .id("chatcmpl-toolask-retry")
                        .model(model)
                        .build());
    }

    /** 可手动取消的 token；用于验证取消后不再重试。 */
    private static final class MutableToken implements RunCancellationToken {
        private final AtomicBoolean cancelled = new AtomicBoolean(false);
        private final List<Runnable> listeners = new ArrayList<>();

        @Override
        public boolean isCancelled() {
            return cancelled.get();
        }

        @Override
        public void onCancel(Runnable listener) {
            if (listener == null) {
                return;
            }
            synchronized (this) {
                if (!cancelled.get()) {
                    listeners.add(listener);
                    return;
                }
            }
            listener.run();
        }

        @Override
        public void removeCancelListener(Runnable listener) {
            synchronized (this) {
                listeners.remove(listener);
            }
        }

        private void cancel() {
            List<Runnable> snapshot;
            synchronized (this) {
                if (!cancelled.compareAndSet(false, true)) {
                    return;
                }
                snapshot = new ArrayList<>(listeners);
                listeners.clear();
            }
            snapshot.forEach(Runnable::run);
        }
    }
}
