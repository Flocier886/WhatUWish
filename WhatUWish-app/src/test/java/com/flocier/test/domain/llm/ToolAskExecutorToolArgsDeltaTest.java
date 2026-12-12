package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.LlmRuntimeDependencies;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.ToolArgsDeltaPayload;
import com.flocier.domain.agent.runtime.llm.DomainMessageConverter;
import com.flocier.domain.agent.runtime.llm.LlmBehaviorConfig;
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
import org.junit.Assert;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.metadata.ChatGenerationMetadata;
import org.springframework.ai.chat.metadata.ChatResponseMetadata;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatModel;
import reactor.core.publisher.Flux;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * T-20261212-155：ToolAskExecutor 的 onDelta 接线。
 *
 * <p>流式工具参数产生 TOOL_ARGS_DELTA；非流式回退不产生幽灵参数；发布异常不影响
 * LLM 调用与工具执行结果。</p>
 */
public class ToolAskExecutorToolArgsDeltaTest {

    @Test
    public void streamingToolCallFragmentsPublishArgsDeltas() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        when(primary.stream(any(Prompt.class))).thenReturn(Flux.just(
                chunk(toolCall("call-1", "workspace_write", "{\"path\":\"a\"")),
                chunk(toolCall("call-1", "", "{\"path\":\"a\"}")),
                chunk(toolCall("call-1", "", "{\"path\":\"a\"}"))));
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);
        List<RuntimeEventDraft> drafts = new ArrayList<>();

        ToolAskResponse result = executor(primary, ledger, drafts::add)
                .execute(requestWithIdentity());

        Assert.assertEquals(1, result.getToolCalls().size());
        Assert.assertEquals("{\"path\":\"a\"}",
                result.getToolCalls().get(0).getFunction().getArguments());

        List<ToolArgsDeltaPayload> payloads = drafts.stream()
                .filter(draft -> draft.getEventType() == RuntimeEventType.TOOL_ARGS_DELTA)
                .map(RuntimeEventDraft::getPayload)
                .map(ToolArgsDeltaPayload.class::cast)
                .toList();
        Assert.assertEquals(2, payloads.size());
        Assert.assertEquals("{\"path\":\"a\"", payloads.get(0).argumentsDelta());
        Assert.assertEquals("}", payloads.get(1).argumentsDelta());
        Assert.assertEquals(1, payloads.get(0).chunkIndex());
        Assert.assertEquals(2, payloads.get(1).chunkIndex());
        Assert.assertEquals("workspace_write", payloads.get(0).toolName());
        verify(ledger, times(1)).recordToolAsk(any(), any());
    }

    @Test
    public void nonStreamFallbackPublishesNoToolArgsDelta() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        ChatResponse finishOnly = chunk(null);
        when(primary.stream(any(Prompt.class))).thenReturn(Flux.just(finishOnly));
        when(primary.call(any(Prompt.class))).thenReturn(textResponse("回退正文"));
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);
        List<RuntimeEventDraft> drafts = new ArrayList<>();

        ToolAskResponse result = executor(primary, ledger, drafts::add)
                .execute(requestWithIdentity());

        Assert.assertEquals("回退正文", result.getThought());
        Assert.assertTrue("非流式回退不得产生幽灵参数",
                drafts.stream().noneMatch(draft -> draft.getEventType() == RuntimeEventType.TOOL_ARGS_DELTA));
        verify(primary, times(1)).call(any(Prompt.class));
    }

    @Test
    public void publisherFailureDoesNotBreakToolExecution() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        when(primary.stream(any(Prompt.class))).thenReturn(Flux.just(
                chunk(toolCall("call-1", "workspace_write", "{\"a\":")),
                chunk(toolCall("call-1", "", "1}"))));
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);
        RuntimeEventPublisher failing = draft -> {
            throw new IllegalStateException("live sink down");
        };

        ToolAskResponse result = executor(primary, ledger, failing)
                .execute(requestWithIdentity());

        Assert.assertEquals(1, result.getToolCalls().size());
        Assert.assertEquals("{\"a\":1}",
                result.getToolCalls().get(0).getFunction().getArguments());
        verify(ledger, times(1)).recordToolAsk(any(), any());
        verify(primary, never()).call(any(Prompt.class));
    }

    private ToolAskExecutor executor(OpenAiChatModel primary, LedgerFactService ledger,
                                     RuntimeEventPublisher publisher) {
        LlmModelResolver resolver = Mockito.mock(LlmModelResolver.class);
        when(resolver.resolve(any(LlmResolvedModel.class))).thenReturn(primary);
        LlmRuntimeDependencies dependencies = new LlmRuntimeDependencies(
                new LlmSettingsRegistry(singleModelSettings()),
                resolver,
                new OpenAiChatOptionsFactory(),
                new DomainMessageConverter(),
                new LlmResponseMapper());
        return new ToolAskExecutor(dependencies, ledger, publisher);
    }

    private LlmSettings singleModelSettings() {
        Map<String, LlmModelConfig> models = new LinkedHashMap<>();
        models.put("primary", LlmModelConfig.builder()
                .model("primary-model")
                .baseUrl("https://primary.example.com")
                .build());
        return LlmSettings.builder()
                .defaultModel("primary")
                .models(models)
                .behavior(LlmBehaviorConfig.builder()
                        .extractUsage(false)
                        .enableFallback(false)
                        .maxRetries(0)
                        .retryBaseDelayMs(0L)
                        .retryBackoffFactor(1.0d)
                        .retryMaxDelayMs(0L)
                        .retryJitter(false)
                        .build())
                .build();
    }

    private ToolAskRequest requestWithIdentity() {
        Map<String, Object> attributes = new LinkedHashMap<>();
        attributes.put("llmInvocationId", "inv-tool-args");
        attributes.put("sessionId", "session-tool-args");
        attributes.put("runId", "run-tool-args");
        attributes.put("requestId", "request-tool-args");
        attributes.put("agentId", "agent-tool-args");
        return ToolAskRequest.builder()
                .messages(List.of(LlmMessage.builder()
                        .role(LlmMessageRole.USER)
                        .content("tool args delta test")
                        .build()))
                .toolDefinitions(Map.of())
                .currentStep(1)
                .maxStep(5)
                .attributes(new LinkedHashMap<>(attributes))
                .build();
    }

    private ChatResponse chunk(AssistantMessage.ToolCall toolCall) {
        AssistantMessage message = AssistantMessage.builder()
                .content("")
                .properties(Map.of())
                .toolCalls(toolCall == null ? List.of() : List.of(toolCall))
                .build();
        return new ChatResponse(List.of(new Generation(message,
                ChatGenerationMetadata.builder().finishReason(toolCall == null ? "STOP" : "").build())));
    }

    private ChatResponse textResponse(String text) {
        Generation generation = new Generation(new AssistantMessage(text),
                ChatGenerationMetadata.builder().finishReason("stop").build());
        return new ChatResponse(List.of(generation),
                ChatResponseMetadata.builder().id("chatcmpl-tool-args").model("primary-model").build());
    }

    private AssistantMessage.ToolCall toolCall(String id, String name, String arguments) {
        return new AssistantMessage.ToolCall(id, "function", name, arguments);
    }
}
