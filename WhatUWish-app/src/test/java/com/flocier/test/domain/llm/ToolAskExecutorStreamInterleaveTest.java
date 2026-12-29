package com.flocier.test.domain.llm;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.domain.agent.runtime.LlmRuntimeDependencies;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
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
import com.flocier.domain.agent.runtime.llm.LlmTimeouts;
import com.flocier.domain.agent.runtime.llm.OpenAiChatOptionsFactory;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskExecutor;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.infrastructure.adapter.port.SpringAiLlmChatModelFactory;
import com.sun.net.httpserver.HttpServer;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.ai.openai.OpenAiChatModel;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * T-20261229-513：生产流式路径（SSE → RawStreamingOpenAiApi/parseStreamChunk → OpenAiChatModel
 * → LlmStreamAggregator → ToolAskExecutor）正文与 tool_calls 交错回归。
 *
 * <p>只绑定本机回环地址构造 SSE 夹具，不连接外网或真实模型；锁定「正文分片 + tool_calls 分片
 * （含空 content）+ finish_reason=tool_calls」交错时 {@link ToolAskResponse#getThought()} 不丢正文
 * 且工具调用参数完整。</p>
 */
public class ToolAskExecutorStreamInterleaveTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final AtomicReference<String> SSE_BODY = new AtomicReference<>();

    private HttpServer server;
    private String baseUrl;

    @Before
    public void startServer() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            exchange.getRequestBody().readAllBytes();
            exchange.getResponseHeaders().add("Content-Type", "text/event-stream; charset=utf-8");
            exchange.sendResponseHeaders(200, 0);
            try (OutputStream out = exchange.getResponseBody()) {
                String body = SSE_BODY.get();
                if (body != null) {
                    for (String line : body.split("\n")) {
                        if (line.isEmpty()) {
                            continue;
                        }
                        out.write(("data: " + line + "\n\n").getBytes(StandardCharsets.UTF_8));
                        out.flush();
                    }
                }
                out.write("data: [DONE]\n\n".getBytes(StandardCharsets.UTF_8));
                out.flush();
            }
        });
        server.start();
        baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
    }

    @After
    public void stopServer() {
        if (server != null) {
            server.stop(0);
        }
    }

    @Test
    public void productionStreamingPathKeepsNarrationWhenContentAndToolCallsInterleave() throws Exception {
        SSE_BODY.set(join(
                deltaEvent("我先查看配置，", null, null),
                toolEvent(0, "call_1", "browser_search", "", true),
                deltaEvent("再定位目录。", null, null),
                toolEvent(0, null, null, "{\"query\":\"bilibili", true),
                toolEvent(0, null, null, " 搜索\"}", true),
                finishEvent("tool_calls")));

        ToolAskResponse result = executeToolAsk();

        Assert.assertEquals("正文与 tool_calls 交错时必须保留全部正文",
                "我先查看配置，再定位目录。", result.getThought());
        Assert.assertNotNull("工具调用列表不得为空", result.getToolCalls());
        Assert.assertEquals(1, result.getToolCalls().size());
        Assert.assertEquals("call_1", result.getToolCalls().get(0).getId());
        Assert.assertEquals("browser_search",
                result.getToolCalls().get(0).getFunction().getName());
        Assert.assertEquals("{\"query\":\"bilibili 搜索\"}",
                result.getToolCalls().get(0).getFunction().getArguments());
        Assert.assertEquals("TOOL_CALLS", result.getFinishReason());
        Assert.assertFalse(result.isCompleted());
    }

    @Test
    public void productionStreamingPathKeepsNarrationAcrossEmptyContentToolChunksAndParallelCalls()
            throws Exception {
        SSE_BODY.set(join(
                deltaEvent("开始", null, null),
                toolEvent(0, "call_a", "workspace_list", "", true),
                deltaEvent("并行", null, null),
                toolEvent(0, null, null, "{\"path\":", true),
                toolEvent(0, null, null, "\".\"}", true),
                toolEvent(1, "call_b", "workspace_read", "", true),
                deltaEvent("调用", null, null),
                toolEvent(1, null, null, "{\"file\":", true),
                toolEvent(1, null, null, "\"README.md\"}", true),
                finishEvent("tool_calls")));

        ToolAskResponse result = executeToolAsk();

        Assert.assertEquals("并行工具分片之间的空 content 不得覆盖正文",
                "开始并行调用", result.getThought());
        Assert.assertEquals(2, result.getToolCalls().size());
        Assert.assertEquals("call_a", result.getToolCalls().get(0).getId());
        Assert.assertEquals("workspace_list",
                result.getToolCalls().get(0).getFunction().getName());
        Assert.assertEquals("{\"path\":\".\"}",
                result.getToolCalls().get(0).getFunction().getArguments());
        Assert.assertEquals("call_b", result.getToolCalls().get(1).getId());
        Assert.assertEquals("workspace_read",
                result.getToolCalls().get(1).getFunction().getName());
        Assert.assertEquals("{\"file\":\"README.md\"}",
                result.getToolCalls().get(1).getFunction().getArguments());
        Assert.assertEquals("TOOL_CALLS", result.getFinishReason());
    }

    private ToolAskResponse executeToolAsk() {
        LlmModelConfig modelConfig = LlmModelConfig.builder()
                .provider("test")
                .model("primary-model")
                .baseUrl(baseUrl)
                .apiKey("test-key")
                .interfacePath("/v1/chat/completions")
                .parallelToolCalls(true)
                .build();
        OpenAiChatModel chatModel = new SpringAiLlmChatModelFactory().create(
                LlmResolvedModel.builder()
                        .alias("primary")
                        .config(modelConfig)
                        .build(),
                LlmTimeouts.resolve(modelConfig, 60, 5, 30));
        LlmModelResolver resolver = Mockito.mock(LlmModelResolver.class);
        when(resolver.resolve(any(LlmResolvedModel.class))).thenReturn(chatModel);
        LlmRuntimeDependencies dependencies = new LlmRuntimeDependencies(
                new LlmSettingsRegistry(singleModelSettings()),
                resolver,
                new OpenAiChatOptionsFactory(),
                new DomainMessageConverter(),
                new LlmResponseMapper());
        ToolAskExecutor executor = new ToolAskExecutor(
                dependencies, Mockito.mock(LedgerFactService.class), RuntimeEventPublisher.noop());
        return executor.execute(request());
    }

    private LlmSettings singleModelSettings() {
        Map<String, LlmModelConfig> models = new LinkedHashMap<>();
        models.put("primary", LlmModelConfig.builder()
                .provider("test")
                .model("primary-model")
                .baseUrl(baseUrl)
                .apiKey("test-key")
                .interfacePath("/v1/chat/completions")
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

    private ToolAskRequest request() {
        Map<String, Object> attributes = new LinkedHashMap<>();
        attributes.put("scene", "react_tool_ask");
        attributes.put("llmInvocationId", "inv-stream-interleave");
        attributes.put("sessionId", "session-stream-interleave");
        attributes.put("runId", "run-stream-interleave");
        attributes.put("requestId", "request-stream-interleave");
        attributes.put("agentId", "agent-stream-interleave");
        return ToolAskRequest.builder()
                .messages(List.of(LlmMessage.builder()
                        .role(LlmMessageRole.USER)
                        .content("stream interleave fixture")
                        .build()))
                .toolDefinitions(Map.of())
                .currentStep(2)
                .maxStep(10)
                .attributes(attributes)
                .build();
    }

    private static String join(Map<String, Object>... events) {
        StringBuilder body = new StringBuilder();
        for (Map<String, Object> event : events) {
            if (body.length() > 0) {
                body.append('\n');
            }
            body.append(toJson(event));
        }
        return body.toString();
    }

    private static Map<String, Object> deltaEvent(String content, String reasoning, String finishReason) {
        Map<String, Object> delta = new LinkedHashMap<>();
        if (content != null) {
            delta.put("content", content);
        }
        if (reasoning != null) {
            delta.put("reasoning_content", reasoning);
        }
        Map<String, Object> choice = new LinkedHashMap<>();
        choice.put("index", 0);
        choice.put("delta", delta);
        choice.put("finish_reason", finishReason);
        return chunk(choice);
    }

    /**
     * tool_calls 分片；{@code emptyContent=true} 时显式带 {@code "content":""}，
     * 覆盖网关在工具窗口发送空 content 的真实形态。
     */
    private static Map<String, Object> toolEvent(int index, String id, String name, String arguments,
                                                 boolean emptyContent) {
        Map<String, Object> function = new LinkedHashMap<>();
        if (name != null) {
            function.put("name", name);
        }
        if (arguments != null) {
            function.put("arguments", arguments);
        }
        Map<String, Object> toolCall = new LinkedHashMap<>();
        toolCall.put("index", index);
        if (id != null) {
            toolCall.put("id", id);
            toolCall.put("type", "function");
        }
        toolCall.put("function", function);
        Map<String, Object> delta = new LinkedHashMap<>();
        if (emptyContent) {
            delta.put("content", "");
        }
        delta.put("tool_calls", List.of(toolCall));
        Map<String, Object> choice = new LinkedHashMap<>();
        choice.put("index", 0);
        choice.put("delta", delta);
        choice.put("finish_reason", null);
        return chunk(choice);
    }

    private static Map<String, Object> finishEvent(String finishReason) {
        return deltaEvent(null, null, finishReason);
    }

    private static Map<String, Object> chunk(Map<String, Object> choice) {
        return Map.of("id", "chatcmpl-stream-interleave",
                "object", "chat.completion.chunk",
                "model", "primary-model",
                "choices", List.of(choice));
    }

    private static String toJson(Object value) {
        try {
            return MAPPER.writeValueAsString(value);
        } catch (Exception failure) {
            throw new IllegalStateException(failure);
        }
    }
}
