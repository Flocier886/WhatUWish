package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.LlmTimeouts;
import com.flocier.infrastructure.adapter.port.SpringAiLlmChatModelFactory;
import org.junit.Test;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.ai.openai.api.OpenAiApi;
import org.springframework.http.client.ClientHttpRequestFactory;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.client.RestClient;

import java.net.http.HttpClient;
import java.time.Duration;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

/**
 * T-20261211-121：Spring AI 模型工厂把超时参数原样落到 HTTP 客户端。
 */
public class SpringAiLlmChatModelFactoryTest {

    private final SpringAiLlmChatModelFactory factory = new SpringAiLlmChatModelFactory();

    @Test
    public void shouldBuildChatModelWithResolvedConfig() {
        OpenAiChatModel chatModel = factory.create(resolvedModel(), new LlmTimeouts(120, 10, 30, 30));

        assertNotNull(chatModel);
        assertEquals("gpt-4o-mini", chatModel.getDefaultOptions().getModel());
    }

    @Test
    public void shouldApplyConnectAndRequestTimeoutsToHttpClient() {
        OpenAiChatModel chatModel = factory.create(resolvedModel(), new LlmTimeouts(120, 3, 7, 7));

        OpenAiApi openAiApi = (OpenAiApi) ReflectionTestUtils.getField(chatModel, "openAiApi");
        RestClient restClient = (RestClient) ReflectionTestUtils.getField(openAiApi, "restClient");
        ClientHttpRequestFactory requestFactory =
                (ClientHttpRequestFactory) ReflectionTestUtils.getField(restClient, "clientRequestFactory");
        JdkClientHttpRequestFactory jdkRequestFactory = (JdkClientHttpRequestFactory) requestFactory;

        Duration readTimeout = (Duration) ReflectionTestUtils.getField(jdkRequestFactory, "readTimeout");
        HttpClient httpClient = (HttpClient) ReflectionTestUtils.getField(jdkRequestFactory, "httpClient");

        assertEquals(Duration.ofSeconds(7), readTimeout);
        assertEquals(Duration.ofSeconds(3), httpClient.connectTimeout().orElseThrow());
    }

    private LlmResolvedModel resolvedModel() {
        LlmModelConfig config = LlmModelConfig.builder()
                .provider("local")
                .model("gpt-4o-mini")
                .baseUrl("https://api.example.com")
                .apiKey("test-key")
                .interfacePath("/v1/chat/completions")
                .build();
        return LlmResolvedModel.builder()
                .alias("default-chat")
                .config(config)
                .build();
    }
}
