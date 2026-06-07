package com.flocier.domain.agent.runtime.llm;

import lombok.RequiredArgsConstructor;
import org.springframework.ai.chat.client.ChatClient;
import org.springframework.ai.chat.memory.ChatMemory;
import org.springframework.stereotype.Component;

import java.util.function.Consumer;

@Component
@RequiredArgsConstructor
public class LLM {

    public static final String CHAT_MEMORY_RETRIEVE_SIZE_KEY = "chat_memory_response_size";

    public String call(ChatClient chatClient,
                       String userPrompt,
                       Consumer<ChatClient.ChatClientRequestSpec> customizer,
                       String sessionId,
                       Integer retrieveSize) {
        ChatClient.CallResponseSpec spec = chatClient.prompt(userPrompt)
                .advisors(advisor -> {
                    if (sessionId != null && !sessionId.isBlank()) {
                        advisor.param(ChatMemory.CONVERSATION_ID, sessionId);
                    }
                    if (retrieveSize != null) {
                        advisor.param(CHAT_MEMORY_RETRIEVE_SIZE_KEY, retrieveSize);
                    }
                })
                .call();
        if (customizer != null) {
            customizer.accept(chatClient.prompt(userPrompt));
        }
        return spec.content();
    }
}
