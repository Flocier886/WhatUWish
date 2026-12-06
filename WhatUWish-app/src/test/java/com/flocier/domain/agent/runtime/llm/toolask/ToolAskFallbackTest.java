package com.flocier.domain.agent.runtime.llm.toolask;

import org.junit.Assert;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.metadata.ChatGenerationMetadata;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatModel;
import reactor.core.publisher.Flux;

import java.util.ArrayList;
import java.util.List;

/** T-20261205-07 P2-C：只有 finishReason 的流必须触发一次非流式回退。 */
public class ToolAskFallbackTest {

    @Test
    public void shouldFallBackToNonStreamWhenStreamHasOnlyFinishReason() {
        OpenAiChatModel chatModel = Mockito.mock(OpenAiChatModel.class);
        Prompt prompt = new Prompt("hi");
        ChatResponse finishOnly = response("", "STOP");
        ChatResponse fallback = response("回退后的正文", "STOP");
        Mockito.when(chatModel.stream(prompt)).thenReturn(Flux.just(finishOnly));
        Mockito.when(chatModel.call(prompt)).thenReturn(fallback);

        ChatResponse result = ToolAskExecutor.streamOrFallback(chatModel, prompt, "test-model", 1, 30, null);

        Assert.assertEquals("回退后的正文", result.getResult().getOutput().getText());
        Mockito.verify(chatModel, Mockito.times(1)).stream(prompt);
        Mockito.verify(chatModel, Mockito.times(1)).call(prompt);
    }

    @Test
    public void shouldNotFallBackWhenStreamHasContent() {
        OpenAiChatModel chatModel = Mockito.mock(OpenAiChatModel.class);
        Prompt prompt = new Prompt("hi");
        ChatResponse content = response("流式正文", "STOP");
        Mockito.when(chatModel.stream(prompt)).thenReturn(Flux.just(content));

        ChatResponse result = ToolAskExecutor.streamOrFallback(chatModel, prompt, "test-model", 1, 30, null);

        Assert.assertEquals("流式正文", result.getResult().getOutput().getText());
        Mockito.verify(chatModel, Mockito.never()).call(Mockito.any(Prompt.class));
    }

    @Test
    public void shouldNotFallBackWhenStreamHasToolCall() {
        OpenAiChatModel chatModel = Mockito.mock(OpenAiChatModel.class);
        Prompt prompt = new Prompt("hi");
        ChatResponse toolOnly = response("", "TOOL_CALLS",
                new AssistantMessage.ToolCall("call-1", "function", "workspace_list", "{}"));
        Mockito.when(chatModel.stream(prompt)).thenReturn(Flux.just(toolOnly));

        ChatResponse result = ToolAskExecutor.streamOrFallback(chatModel, prompt, "test-model", 1, 30, null);

        Assert.assertEquals(1, result.getResult().getOutput().getToolCalls().size());
        Mockito.verify(chatModel, Mockito.never()).call(Mockito.any(Prompt.class));
    }

    @Test
    public void shouldForwardStreamDeltasToObserver() {
        OpenAiChatModel chatModel = Mockito.mock(OpenAiChatModel.class);
        Prompt prompt = new Prompt("hi");
        Mockito.when(chatModel.stream(prompt)).thenReturn(Flux.just(
                response("你", ""), response("好", "STOP")));
        List<String> deltas = new ArrayList<>();

        ChatResponse result = ToolAskExecutor.streamOrFallback(chatModel, prompt, "test-model", 1, 30, null,
                delta -> {
                    if (delta.content() != null) {
                        deltas.add(delta.content());
                    }
                });

        Assert.assertEquals("你好", result.getResult().getOutput().getText());
        Assert.assertEquals(List.of("你", "好"), deltas);
    }

    @Test
    public void shouldNotEmitDeltaWhenStreamFallsBack() {
        OpenAiChatModel chatModel = Mockito.mock(OpenAiChatModel.class);
        Prompt prompt = new Prompt("hi");
        Mockito.when(chatModel.stream(prompt)).thenReturn(Flux.just(response("", "STOP")));
        Mockito.when(chatModel.call(prompt)).thenReturn(response("回退正文", "STOP"));
        List<String> deltas = new ArrayList<>();

        ChatResponse result = ToolAskExecutor.streamOrFallback(chatModel, prompt, "test-model", 1, 30, null,
                delta -> deltas.add(String.valueOf(delta.content())));

        Assert.assertEquals("回退正文", result.getResult().getOutput().getText());
        Assert.assertTrue("回退轮不得伪造 delta", deltas.isEmpty());
    }

    private ChatResponse response(String content, String finishReason, AssistantMessage.ToolCall... toolCalls) {
        AssistantMessage message = AssistantMessage.builder()
                .content(content)
                .toolCalls(List.of(toolCalls))
                .build();
        ChatGenerationMetadata metadata = ChatGenerationMetadata.builder()
                .finishReason(finishReason)
                .build();
        return new ChatResponse(List.of(new Generation(message, metadata)));
    }
}
