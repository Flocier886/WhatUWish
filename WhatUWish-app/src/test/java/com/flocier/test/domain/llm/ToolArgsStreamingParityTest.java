package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.LlmStreamAggregator;
import com.flocier.domain.agent.runtime.llm.LlmTimeouts;
import com.flocier.infrastructure.adapter.port.SpringAiLlmChatModelFactory;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.AfterClass;
import org.junit.Assert;
import org.junit.BeforeClass;
import org.junit.Test;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.messages.UserMessage;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.ai.openai.api.OpenAiApi;
import reactor.core.publisher.Flux;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

/**
 * T-20261213-160：真实网关 SSE 的双路径等价测试。
 *
 * <p>同一份录制自真实网关的 SSE（默认 classpath
 * {@code llm/t160-raw-sse-events.jsonl}，可用 {@code -Dt160.fixture=<path>} 覆盖）
 * 分别经</p>
 * <ol>
 *   <li>Spring AI 1.1.0 默认 {@link OpenAiApi}（会折叠工具调用窗口）；</li>
 *   <li>本项目修复后的 {@link SpringAiLlmChatModelFactory}（逐事件输出）。</li>
 * </ol>
 * <p>断言两者最终 {@code AssistantMessage.ToolCall} 参数逐字节一致，并锁定“默认实现只有 1 帧、
 * 修复后 ≥2 帧”。另外用确定性 SSE fixture 覆盖文本/推理/并行/超长参数回归。</p>
 */
public class ToolArgsStreamingParityTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final AtomicReference<String> SSE_BODY = new AtomicReference<>();
    private static HttpServer server;
    private static String baseUrl;

    @BeforeClass
    public static void startServer() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            byte[] ignored = exchange.getRequestBody().readAllBytes();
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

    @AfterClass
    public static void stopServer() {
        if (server != null) {
            server.stop(0);
        }
    }

    @Test
    public void recordedGatewaySseProducesSameFinalArgumentsThroughBothPipelines() throws Exception {
        String fixtureDescription;
        List<String> lines;
        String override = System.getProperty("t160.fixture");
        if (override != null && !override.isBlank()) {
            Path fixture = Path.of(override);
            Assert.assertTrue("真实网关 SSE fixture 必须存在: " + fixture, Files.exists(fixture));
            lines = Files.readAllLines(fixture, StandardCharsets.UTF_8).stream()
                    .filter(line -> !line.isBlank()).toList();
            fixtureDescription = fixture.toString();
        } else {
            String resource = "llm/t160-raw-sse-events.jsonl";
            try (InputStream input = getClass().getClassLoader().getResourceAsStream(resource)) {
                Assert.assertNotNull("测试资源缺失: " + resource, input);
                lines = new String(input.readAllBytes(), StandardCharsets.UTF_8).lines()
                        .filter(line -> !line.isBlank()).toList();
            }
            fixtureDescription = "classpath:" + resource;
        }
        Assert.assertFalse("fixture 不能为空", lines.isEmpty());
        SSE_BODY.set(String.join("\n", lines));

        PipelineResult legacy = runPipeline(defaultChatModel(), tools());
        PipelineResult fixed = runPipeline(fixedChatModel(), tools());

        Assert.assertEquals("Spring AI 1.1.0 默认实现应把工具参数折叠为 1 帧（缺陷特征）",
                1, legacy.frameCountForFirstCall());
        Assert.assertTrue("修复后真实 SSE 每调用必须 >=2 帧，实际=" + fixed.framesPerCall(),
                fixed.frameCountForFirstCall() >= 2);
        Assert.assertEquals("两条路径最终工具调用数量一致", legacy.calls().size(), fixed.calls().size());
        Assert.assertFalse("最终工具参数不得为空", fixed.calls().isEmpty());
        for (int i = 0; i < legacy.calls().size(); i++) {
            AssistantMessage.ToolCall left = legacy.calls().get(i);
            AssistantMessage.ToolCall right = fixed.calls().get(i);
            Assert.assertEquals("id 必须一致", left.id(), right.id());
            Assert.assertEquals("name 必须一致", left.name(), right.name());
            Assert.assertEquals("最终参数必须逐字节一致", left.arguments(), right.arguments());
        }
        Assert.assertEquals("修复后增量拼接必须等于最终参数",
                fixed.calls().get(0).arguments(), fixed.concatenatedDeltas().get(0));
        Assert.assertEquals("文本聚合一致",
                legacy.output().getText(), fixed.output().getText());

        Map<String, Object> report = new LinkedHashMap<>();
        report.put("probe", "recorded-gateway-sse-parity");
        report.put("fixture", fixtureDescription);
        report.put("fixtureLineCount", lines.size());
        report.put("legacyFramesPerCall", legacy.framesPerCall());
        report.put("fixedFramesPerCall", fixed.framesPerCall());
        report.put("legacyCalls", describeCalls(legacy.calls()));
        report.put("fixedCalls", describeCalls(fixed.calls()));
        report.put("finalArgumentsByteEqual", true);
        report.put("legacyTextLength", length(legacy.output().getText()));
        report.put("fixedTextLength", length(fixed.output().getText()));
        report.put("legacyReasoningSha256", sha256(String.valueOf(
                legacy.output().getMetadata().get("reasoningContent"))));
        report.put("fixedReasoningSha256", sha256(String.valueOf(
                fixed.output().getMetadata().get("reasoningContent"))));
        // 默认写到模块 target/ 下，避免污染仓库证据目录；需要归档时显式 -Dt160.evidenceDir=<dir>。
        Path out = Path.of(System.getProperty("t160.evidenceDir", "target/t160-evidence"))
                .resolve("04-parity-report.json");
        Files.createDirectories(out.getParent());
        Files.writeString(out, MAPPER.writerWithDefaultPrettyPrinter().writeValueAsString(report),
                StandardCharsets.UTF_8);
    }

    private static List<Map<String, Object>> describeCalls(List<AssistantMessage.ToolCall> calls) {
        List<Map<String, Object>> described = new ArrayList<>();
        for (AssistantMessage.ToolCall call : calls) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", call.id());
            item.put("name", call.name());
            item.put("argumentsLength", length(call.arguments()));
            item.put("argumentsSha256", sha256(call.arguments()));
            described.add(item);
        }
        return described;
    }

    private static int length(String value) {
        return value == null ? 0 : value.length();
    }

    private static String sha256(String value) {
        if (value == null) {
            return null;
        }
        try {
            byte[] hash = java.security.MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (byte b : hash) {
                hex.append(String.format("%02x", b));
            }
            return hex.toString();
        } catch (Exception failure) {
            throw new IllegalStateException(failure);
        }
    }

    @Test
    public void deterministicFixtureCoversTextReasoningParallelEscapedChineseAndLongArguments() throws Exception {
        String longArgument = "{\"path\":\"outputs/long.md\",\"content\":\""
                + "中文与转义\\\"引号\\\"及换行\\n".repeat(120)
                + "\"}";
        List<Map<String, Object>> events = new ArrayList<>();
        Map<String, Object> first = deltaEvent("<reasoning>先思考</reasoning>", null, null);
        events.add(first);
        events.add(deltaEvent("步骤一：", null, null));
        events.add(deltaEvent("调用两个工具。", null, null));
        // 并行调用 0：先 id/name，再切分参数（>2000 字符）
        events.add(toolEvent(0, "call_a", "echo_one", null));
        for (String part : split(longArgument, 37)) {
            events.add(toolEvent(0, null, null, part));
        }
        // 并行调用 1：顺序输出，模拟真实网关索引顺序
        events.add(toolEvent(1, "call_b", "echo_two", null));
        String argsB = "{\"query\":\"Spring Boot\"}";
        for (String part : split(argsB, 5)) {
            events.add(toolEvent(1, null, null, part));
        }
        events.add(finishEvent("tool_calls"));
        SSE_BODY.set(events.stream().map(ToolArgsStreamingParityTest::toJson).reduce((a, b) -> a + "\n" + b).orElse(""));

        PipelineResult legacy = runPipeline(defaultChatModel(), tools());
        PipelineResult fixed = runPipeline(fixedChatModel(), tools());

        Assert.assertEquals("legacy 最终应有 2 个并行调用", 2, legacy.calls().size());
        Assert.assertEquals("fixed 最终应有 2 个并行调用", 2, fixed.calls().size());
        Assert.assertEquals(argsB, fixed.calls().get(1).arguments());
        Assert.assertEquals(longArgument, fixed.calls().get(0).arguments());
        Assert.assertTrue("超长参数调用必须多帧，实际=" + fixed.framesPerCall(),
                fixed.frameCountForFirstCall() >= 2);
        Assert.assertTrue("第二个调用也必须多帧，实际=" + fixed.framesPerCall(),
                fixed.framesPerCall().get("call_b").size() >= 2);
        for (int i = 0; i < legacy.calls().size(); i++) {
            Assert.assertEquals("并行调用最终参数逐字节一致",
                    legacy.calls().get(i).arguments(), fixed.calls().get(i).arguments());
        }
        Assert.assertEquals("推理内容一致", legacy.output().getMetadata().get("reasoningContent"),
                fixed.output().getMetadata().get("reasoningContent"));
        Assert.assertEquals("正文一致", legacy.output().getText(), fixed.output().getText());
    }

    @Test
    public void deterministicFixtureWithoutToolCallsKeepsSingleTextStream() throws Exception {
        List<String> events = List.of(
                toJson(deltaEvent("普通文本流，", null, null)),
                toJson(deltaEvent("无工具调用。", null, null)),
                toJson(finishEvent("stop")));
        SSE_BODY.set(String.join("\n", events));

        PipelineResult legacy = runPipeline(defaultChatModel(), List.of());
        PipelineResult fixed = runPipeline(fixedChatModel(), List.of());

        Assert.assertTrue("无工具调用时不得产生工具参数帧", fixed.framesPerCall().isEmpty());
        Assert.assertEquals("普通文本流最终内容一致", "普通文本流，无工具调用。", fixed.output().getText());
        Assert.assertEquals("普通文本流 legacy/fixed 一致",
                legacy.output().getText(), fixed.output().getText());
    }

    private static OpenAiChatModel defaultChatModel() {
        OpenAiApi api = OpenAiApi.builder()
                .baseUrl(baseUrl)
                .apiKey("test-key")
                .completionsPath("/v1/chat/completions")
                .build();
        return OpenAiChatModel.builder()
                .openAiApi(api)
                .defaultOptions(OpenAiChatOptions.builder().model("auto/deepseek-v4.1-flash").build())
                .build();
    }

    private static OpenAiChatModel fixedChatModel() {
        LlmModelConfig config = LlmModelConfig.builder()
                .provider("test")
                .baseUrl(baseUrl)
                .apiKey("test-key")
                .interfacePath("/v1/chat/completions")
                .model("auto/deepseek-v4.1-flash")
                .parallelToolCalls(true)
                .build();
        return new SpringAiLlmChatModelFactory().create(
                LlmResolvedModel.builder().alias("workbuddy-chat").config(config).build(),
                LlmTimeouts.resolve(config, 60, 5, 60));
    }

    private static List<OpenAiApi.FunctionTool> tools() {
        return List.of(
                new OpenAiApi.FunctionTool(new OpenAiApi.FunctionTool.Function(
                        "回显一", "echo_one",
                        Map.of("type", "object", "properties", Map.of("query", Map.of("type", "string")),
                                "required", List.of("query")), Boolean.FALSE)),
                new OpenAiApi.FunctionTool(new OpenAiApi.FunctionTool.Function(
                        "回显二", "echo_two",
                        Map.of("type", "object", "properties", Map.of("query", Map.of("type", "string")),
                                "required", List.of("query")), Boolean.FALSE)));
    }

    private static PipelineResult runPipeline(OpenAiChatModel chatModel, List<OpenAiApi.FunctionTool> tools) {
        OpenAiChatOptions.Builder options = OpenAiChatOptions.builder()
                .model("auto/deepseek-v4.1-flash")
                .temperature(0.2)
                .maxTokens(2048)
                .internalToolExecutionEnabled(Boolean.FALSE)
                .parallelToolCalls(Boolean.TRUE);
        if (!tools.isEmpty()) {
            options.tools(tools);
        }
        Prompt prompt = new Prompt(List.of(new UserMessage("fixture")), options.build());
        List<ChatResponse> chunks = chatModel.stream(prompt).collectList().block(Duration.ofSeconds(30));
        Assert.assertNotNull("流式响应不得为空", chunks);
        Map<String, List<Integer>> framesPerCall = new LinkedHashMap<>();
        Map<String, StringBuilder> concatenated = new LinkedHashMap<>();
        ChatResponse aggregated = LlmStreamAggregator.aggregate(Flux.fromIterable(chunks), 30, null,
                delta -> delta.toolCalls().forEach(call -> {
                    framesPerCall.computeIfAbsent(call.toolCallId(), key -> new ArrayList<>())
                            .add(call.argumentsDelta() == null ? 0 : call.argumentsDelta().length());
                    concatenated.computeIfAbsent(call.toolCallId(), key -> new StringBuilder())
                            .append(call.argumentsDelta());
                }));
        AssistantMessage output = aggregated.getResult().getOutput();
        Map<String, String> concatenatedByIdOrdered = new LinkedHashMap<>();
        for (AssistantMessage.ToolCall call : output.getToolCalls()) {
            StringBuilder builder = concatenated.get(call.id());
            concatenatedByIdOrdered.put(call.id(), builder == null ? "" : builder.toString());
        }
        return new PipelineResult(chunks, output, framesPerCall,
                new ArrayList<>(concatenatedByIdOrdered.values()));
    }

    private record PipelineResult(List<ChatResponse> chunks, AssistantMessage output,
                                  Map<String, List<Integer>> framesPerCall,
                                  List<String> concatenatedDeltas) {

        List<AssistantMessage.ToolCall> calls() {
            return output.getToolCalls();
        }

        int frameCountForFirstCall() {
            if (framesPerCall.isEmpty()) {
                return 0;
            }
            String firstId = output.getToolCalls().isEmpty() ? framesPerCall.keySet().iterator().next()
                    : output.getToolCalls().get(0).id();
            List<Integer> frames = framesPerCall.get(firstId);
            return frames == null ? 0 : frames.size();
        }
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
        return Map.of("id", "chatcmpl-test", "object", "chat.completion.chunk",
                "model", "auto/deepseek-v4.1-flash", "choices", List.of(choice));
    }

    private static Map<String, Object> toolEvent(int index, String id, String name, String arguments) {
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
        Map<String, Object> delta = Map.of("tool_calls", List.of(toolCall));
        Map<String, Object> choice = new LinkedHashMap<>();
        choice.put("index", 0);
        choice.put("delta", delta);
        choice.put("finish_reason", null);
        return Map.of("id", "chatcmpl-test", "object", "chat.completion.chunk",
                "model", "auto/deepseek-v4.1-flash", "choices", List.of(choice));
    }

    private static Map<String, Object> finishEvent(String finishReason) {
        return deltaEvent(null, null, finishReason);
    }

    private static List<String> split(String text, int size) {
        List<String> parts = new ArrayList<>();
        for (int start = 0; start < text.length(); start += size) {
            parts.add(text.substring(start, Math.min(text.length(), start + size)));
        }
        return parts;
    }

    private static String toJson(Object value) {
        try {
            return MAPPER.writeValueAsString(value);
        } catch (Exception failure) {
            throw new IllegalStateException(failure);
        }
    }
}
