package com.flocier.domain.agent.runtime.llm.executor;

import com.flocier.domain.agent.runtime.LlmRuntimeDependencies;
import com.flocier.domain.agent.runtime.llm.message.LlmRequest;
import com.flocier.domain.agent.runtime.llm.response.LlmResponse;
import com.flocier.domain.agent.runtime.llm.support.LlmResolvedModel;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.stereotype.Component;

/**
 * 新 LLM 运行时的执行入口。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class LlmExecutor {

    private final LlmRuntimeDependencies llmRuntimeDependencies;

    public LlmResponse call(LlmRequest request) {
        validateRequest(request);

        LlmResolvedModel resolvedModel = llmRuntimeDependencies.settingsRegistry().resolve(request.getModel());
        OpenAiChatModel chatModel = llmRuntimeDependencies.modelResolver().resolve(resolvedModel);
        OpenAiChatOptions options = llmRuntimeDependencies.chatOptionsFactory().build(resolvedModel, request);
        Prompt prompt = new Prompt(
                llmRuntimeDependencies.messageConverter().toSpringMessages(request.getMessages()),
                options
        );

        log.info("执行新 LLM 调用, modelAlias={}, model={}", resolvedModel.getAlias(), resolvedModel.getConfig().getModel());
        return llmRuntimeDependencies.responseMapper()
                .map(resolvedModel, chatModel.call(prompt), llmRuntimeDependencies.settingsRegistry().settings().getBehavior());
    }

    private void validateRequest(LlmRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("LlmRequest must not be null");
        }
        if (Boolean.TRUE.equals(request.getStream())) {
            throw new UnsupportedOperationException("Streaming is not implemented in phase 1 LLM runtime");
        }
    }
}
