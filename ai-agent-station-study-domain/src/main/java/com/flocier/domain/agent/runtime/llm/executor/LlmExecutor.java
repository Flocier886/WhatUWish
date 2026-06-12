package com.flocier.domain.agent.runtime.llm.executor;

import com.flocier.domain.agent.runtime.LlmRuntimeDependencies;
import com.flocier.domain.agent.runtime.llm.message.LlmRequest;
import com.flocier.domain.agent.runtime.llm.response.LlmResponse;
import com.flocier.domain.agent.runtime.llm.support.LlmResolvedModel;
import com.flocier.domain.ledger.service.LedgerFactService;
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
    private final LedgerFactService ledgerFactService;

    public LlmResponse call(LlmRequest request) {
        validateRequest(request);

        LlmResolvedModel resolvedModel = llmRuntimeDependencies.settingsRegistry().resolve(request.getModel());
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

        LlmResponse response = llmRuntimeDependencies.responseMapper()
                .map(resolvedModel, chatModel.call(prompt), llmRuntimeDependencies.settingsRegistry().settings().getBehavior());
        ledgerFactService.recordLlmCall(request, response);

        log.info("llm call finished, modelAlias={}, model={}, requestId={}, traceId={}, runId={}, finishReason={}, totalTokens={}, responsePreview={}",
                resolvedModel.getAlias(),
                resolvedModel.getConfig().getModel(),
                attr(request, "requestId"),
                attr(request, "traceId"),
                attr(request, "runId"),
                response == null ? null : response.getFinishReason(),
                response == null || response.getUsage() == null ? null : response.getUsage().getTotalTokens(),
                preview(response == null ? null : response.getText()));
        return response;
    }

    private Object attr(LlmRequest request, String key) {
        if (request == null || request.getAttributes() == null) {
            return null;
        }
        return request.getAttributes().get(key);
    }

    private String preview(String text) {
        if (text == null) {
            return "";
        }
        String normalized = text.replace('\n', ' ').replace('\r', ' ').trim();
        return normalized.length() <= 200 ? normalized : normalized.substring(0, 200) + "...";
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
