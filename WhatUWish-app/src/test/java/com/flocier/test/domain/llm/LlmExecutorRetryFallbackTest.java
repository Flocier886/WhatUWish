package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.LlmRuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.agent.RunCancelledException;
import com.flocier.domain.agent.runtime.llm.DomainMessageConverter;
import com.flocier.domain.agent.runtime.llm.LlmBehaviorConfig;
import com.flocier.domain.agent.runtime.llm.LlmCallException;
import com.flocier.domain.agent.runtime.llm.LlmExecutor;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmModelResolver;
import com.flocier.domain.agent.runtime.llm.LlmRequest;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.LlmResponse;
import com.flocier.domain.agent.runtime.llm.LlmResponseMapper;
import com.flocier.domain.agent.runtime.llm.LlmSettings;
import com.flocier.domain.agent.runtime.llm.LlmSettingsRegistry;
import com.flocier.domain.agent.runtime.llm.OpenAiChatOptionsFactory;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.metadata.ChatGenerationMetadata;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.web.client.ResourceAccessException;

import java.net.http.HttpTimeoutException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * CUTE-D01：瞬态失败有界重试、非瞬态失败不重试、主模型耗尽后切备用模型、取消不重试。
 */
public class LlmExecutorRetryFallbackTest {

    @Test
    public void shouldRetry429ThenSucceed() {
        OpenAiChatModel chatModel = Mockito.mock(OpenAiChatModel.class);
        when(chatModel.call(any(Prompt.class)))
                .thenThrow(new LlmFailureClassifierTest.StatusFailure(429))
                .thenReturn(response("429 后成功"));

        LlmResponse result = executor(singleModelSettings(behavior(2L, true)), chatModel, chatModel).call(request());

        assertNotNull(result);
        assertEquals("429 后成功", result.getText());
        verify(chatModel, times(2)).call(any(Prompt.class));
    }

    @Test
    public void shouldRetry5xxThenSucceed() {
        OpenAiChatModel chatModel = Mockito.mock(OpenAiChatModel.class);
        when(chatModel.call(any(Prompt.class)))
                .thenThrow(new LlmFailureClassifierTest.StatusFailure(503))
                .thenReturn(response("5xx 后成功"));

        LlmResponse result = executor(singleModelSettings(behavior(2L, true)), chatModel, chatModel).call(request());

        assertEquals("5xx 后成功", result.getText());
        verify(chatModel, times(2)).call(any(Prompt.class));
    }

    @Test
    public void shouldRetryTimeoutThenSucceed() {
        OpenAiChatModel chatModel = Mockito.mock(OpenAiChatModel.class);
        when(chatModel.call(any(Prompt.class)))
                .thenThrow(new ResourceAccessException("I/O error",
                        new HttpTimeoutException("request timed out")))
                .thenReturn(response("超时后成功"));

        LlmResponse result = executor(singleModelSettings(behavior(2L, true)), chatModel, chatModel).call(request());

        assertEquals("超时后成功", result.getText());
        verify(chatModel, times(2)).call(any(Prompt.class));
    }

    @Test
    public void shouldNotRetryNonRetryable4xx() {
        OpenAiChatModel chatModel = Mockito.mock(OpenAiChatModel.class);
        when(chatModel.call(any(Prompt.class)))
                .thenThrow(new LlmFailureClassifierTest.StatusFailure(400));

        try {
            executor(singleModelSettings(behavior(2L, true)), chatModel, chatModel).call(request());
            fail("400 必须直接失败");
        } catch (LlmCallException failure) {
            assertEquals("LLM_INVALID_REQUEST", failure.getErrorCode());
            assertEquals("大模型请求参数不被支持，请检查模型配置后重试", failure.getUserMessage());
        }
        verify(chatModel, times(1)).call(any(Prompt.class));
    }

    @Test
    public void shouldStopAfterBoundedRetryBudget() {
        OpenAiChatModel chatModel = Mockito.mock(OpenAiChatModel.class);
        when(chatModel.call(any(Prompt.class)))
                .thenThrow(new LlmFailureClassifierTest.StatusFailure(503));

        try {
            executor(singleModelSettings(behavior(2L, true)), chatModel, chatModel).call(request());
            fail("重试耗尽后必须失败");
        } catch (LlmCallException failure) {
            assertEquals("LLM_SERVER_ERROR", failure.getErrorCode());
            assertEquals("大模型服务暂时不可用，请稍后重试", failure.getUserMessage());
        }
        verify(chatModel, times(3)).call(any(Prompt.class));
    }

    @Test
    public void shouldFallbackToBackupModelAfterPrimaryExhaustion() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        OpenAiChatModel backup = Mockito.mock(OpenAiChatModel.class);
        when(primary.call(any(Prompt.class)))
                .thenThrow(new LlmFailureClassifierTest.StatusFailure(503));
        when(backup.call(any(Prompt.class))).thenReturn(response("备用模型结果", "backup-model"));

        LlmSettings settings = settings(
                LlmModelConfig.builder()
                        .model("primary-model")
                        .baseUrl("https://primary.example.com")
                        .fallbackModels(List.of("backup"))
                        .build(),
                LlmModelConfig.builder()
                        .model("backup-model")
                        .baseUrl("https://backup.example.com")
                        .build(),
                behavior(0L, true, 0));

        LlmResponse result = executor(settings, primary, backup).call(request());

        assertEquals("备用模型结果", result.getText());
        verify(primary, times(1)).call(any(Prompt.class));
        verify(backup, times(1)).call(any(Prompt.class));
    }

    @Test
    public void shouldNotFallbackForNonRetryableInvalidRequest() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        OpenAiChatModel backup = Mockito.mock(OpenAiChatModel.class);
        when(primary.call(any(Prompt.class)))
                .thenThrow(new LlmFailureClassifierTest.StatusFailure(400));

        LlmSettings settings = settings(
                LlmModelConfig.builder()
                        .model("primary-model")
                        .baseUrl("https://primary.example.com")
                        .fallbackModels(List.of("backup"))
                        .build(),
                LlmModelConfig.builder()
                        .model("backup-model")
                        .baseUrl("https://backup.example.com")
                        .build(),
                behavior(0L, true, 0));

        try {
            executor(settings, primary, backup).call(request());
            fail("400 不应切换备用模型");
        } catch (LlmCallException failure) {
            assertEquals("LLM_INVALID_REQUEST", failure.getErrorCode());
        }
        verify(backup, never()).call(any(Prompt.class));
    }

    @Test
    public void shouldNotFallbackWhenBehaviorDisablesIt() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        OpenAiChatModel backup = Mockito.mock(OpenAiChatModel.class);
        when(primary.call(any(Prompt.class)))
                .thenThrow(new LlmFailureClassifierTest.StatusFailure(503));

        LlmSettings settings = settings(
                LlmModelConfig.builder()
                        .model("primary-model")
                        .baseUrl("https://primary.example.com")
                        .fallbackModels(List.of("backup"))
                        .build(),
                LlmModelConfig.builder()
                        .model("backup-model")
                        .baseUrl("https://backup.example.com")
                        .build(),
                behavior(0L, false, 0));

        try {
            executor(settings, primary, backup).call(request());
            fail("关闭回退时不应切换备用模型");
        } catch (LlmCallException failure) {
            assertEquals("LLM_SERVER_ERROR", failure.getErrorCode());
        }
        verify(backup, never()).call(any(Prompt.class));
    }

    @Test
    public void shouldNotRetryCancelledCall() {
        OpenAiChatModel chatModel = Mockito.mock(OpenAiChatModel.class);
        when(chatModel.call(any(Prompt.class))).thenThrow(new RunCancelledException());

        try {
            executor(singleModelSettings(behavior(2L, true)), chatModel, chatModel).call(request());
            fail("取消必须直接抛出");
        } catch (RunCancelledException expected) {
            assertTrue(true);
        }
        verify(chatModel, times(1)).call(any(Prompt.class));
    }

    @Test
    public void shouldNotInvokeModelWhenTokenAlreadyCancelled() {
        OpenAiChatModel chatModel = Mockito.mock(OpenAiChatModel.class);
        RunCancellationToken token = new RunCancellationToken() {
            @Override
            public boolean isCancelled() {
                return true;
            }
        };

        try {
            executor(singleModelSettings(behavior(2L, true)), chatModel, chatModel).call(request(), token);
            fail("已取消的 Run 不应发起 LLM 调用");
        } catch (RunCancelledException expected) {
            assertTrue(true);
        }
        verify(chatModel, never()).call(any(Prompt.class));
    }

    private LlmExecutor executor(LlmSettings settings, OpenAiChatModel primary, OpenAiChatModel backup) {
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
        return new LlmExecutor(dependencies, Mockito.mock(LedgerFactService.class));
    }

    private LlmSettings singleModelSettings(LlmBehaviorConfig behavior) {
        return settings(
                LlmModelConfig.builder()
                        .model("primary-model")
                        .baseUrl("https://primary.example.com")
                        .build(),
                null,
                behavior);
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

    private LlmBehaviorConfig behavior(long baseDelayMs, boolean enableFallback) {
        return behavior(baseDelayMs, enableFallback, 2);
    }

    private LlmBehaviorConfig behavior(long baseDelayMs, boolean enableFallback, int maxRetries) {
        return LlmBehaviorConfig.builder()
                .extractUsage(false)
                .enableFallback(enableFallback)
                .maxRetries(maxRetries)
                .retryBaseDelayMs(baseDelayMs)
                .retryBackoffFactor(1.0d)
                .retryMaxDelayMs(baseDelayMs)
                .retryJitter(false)
                .build();
    }

    private LlmRequest request() {
        return LlmRequest.builder()
                .messages(List.of(LlmMessage.builder()
                        .role(LlmMessageRole.USER)
                        .content("retry test")
                        .build()))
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
                        .id("chatcmpl-retry-test")
                        .model(model)
                        .build());
    }
}
