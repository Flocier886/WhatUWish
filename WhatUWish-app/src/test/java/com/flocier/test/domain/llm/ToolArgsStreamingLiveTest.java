package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmResolvedModel;
import com.flocier.domain.agent.runtime.llm.LlmStreamAggregator;
import com.flocier.domain.agent.runtime.llm.LlmTimeouts;
import com.flocier.infrastructure.adapter.port.SpringAiLlmChatModelFactory;
import org.junit.Assert;
import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.junit.runners.BlockJUnit4ClassRunner;
import org.junit.runners.model.FrameworkMethod;
import org.junit.runners.model.InitializationError;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.messages.UserMessage;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.ai.openai.api.OpenAiApi;
import reactor.core.publisher.Flux;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * T-20261213-160 真实网关诊断：统计 {@code chatModel.stream()} 暴露的工具参数分片。
 *
 * <p>两个对照使用同一模型/prompt：</p>
 * <ol>
 *   <li>{@code default}：Spring AI 1.1.0 原生 {@link OpenAiApi}（修复前工厂等价路径），
 *       预期把工具窗口折叠为 1 帧；</li>
 *   <li>{@code fixed}：生产 {@link SpringAiLlmChatModelFactory}，预期逐 SSE 事件暴露 ≥2 帧。</li>
 * </ol>
 *
 * <p>不启动 Spring 容器、不写数据库。证据只记录帧数/长度/分类/hash，不记录参数正文。</p>
 *
 * <p><b>默认跳过</b>（避免无网关机器跑全量时失败/挂起）。只有显式开关才访问网络/真实模型：</p>
 * <pre>
 * mvn -o test -DskipTests=false -Dtest=ToolArgsStreamingLiveTest \
 *   -Dt160.live=true -Dsurefire.failIfNoSpecifiedTests=false
 * # 或设置环境变量 T160_LIVE=true
 * </pre>
 * <p>密钥只从环境变量 {@code MAGPIE_GATEWAY_KEY} 读取（不回退到任何内置值）；
 * 可用 {@code -Dt160.baseUrl/-Dt160.model} 覆盖默认本地代理与模型。</p>
 */
@RunWith(ToolArgsStreamingLiveTest.LiveGateRunner.class)
public class ToolArgsStreamingLiveTest {

    /**
     * 条件忽略 runner：默认把整个类标记为 ignored，使 surefire 明确报告 skipped，
     * 而不是把 Assumption 当成通过；带 {@code -Dt160.live=true} 时才执行。
     */
    public static class LiveGateRunner extends BlockJUnit4ClassRunner {

        public LiveGateRunner(Class<?> testClass) throws InitializationError {
            super(testClass);
        }

        @Override
        protected boolean isIgnored(FrameworkMethod child) {
            return !liveEnabled() || super.isIgnored(child);
        }
    }

    private static final String DEFAULT_BASE_URL = "http://127.0.0.1:3425";
    private static final String DEFAULT_MODEL = "auto/deepseek-v4.1-flash";

    private static final String PROMPT = "请务必真实调用 workspace_write 工具一次，把一段约 700 字的中文验收说明写入 "
            + "outputs/t160-probe.md，内容分三节：目标、步骤、结论。必须调用工具，不要只描述计划。";

    @Test
    public void defaultSpringAiPipelineFoldsLiveToolArgsIntoOneChunk() throws Exception {
        assumeLiveEnabled();
        LiveProbe probe = runProbe(defaultChatModel(), buildPrompt());
        writeReport("02b-spring-ai-default-prefix.json", "spring-ai-default-openai-api", probe);

        System.out.println("[T-160][default] springAiChunks=" + probe.chunks().size()
                + " framesPerCall=" + probe.framesPerCall()
                + " finalCalls=" + probe.finalCalls());
        Assert.assertTrue("默认 Spring AI 1.1.0 应对每个长参数调用只暴露 1 帧（缺陷特征），实际="
                        + probe.framesPerCall(),
                probe.framesPerCall().values().stream().allMatch(frames -> frames.size() == 1));
    }

    @Test
    public void fixedFactoryExposesIncrementalToolArgumentChunks() throws Exception {
        assumeLiveEnabled();
        LiveProbe probe = runProbe(fixedChatModel(), buildPrompt());
        writeReport("02-spring-ai-chunk-diagnostics.json", "spring-ai-chat-model-stream-fixed", probe);

        System.out.println("[T-160][fixed] springAiChunks=" + probe.chunks().size()
                + " framesPerCall=" + probe.framesPerCall()
                + " finalCalls=" + probe.finalCalls());
        boolean longCallMultiFrame = probe.framesPerCall().values().stream()
                .anyMatch(frames -> frames.size() >= 2);
        Assert.assertTrue("修复后真实 Spring AI 流必须对长工具参数暴露 >=2 个增量分片，实际="
                        + probe.framesPerCall(),
                longCallMultiFrame);
        for (Map<String, Object> call : probe.finalCalls()) {
            Assert.assertTrue("最终工具参数必须非空", (Integer) call.get("argumentsLength") > 0);
        }
    }

    private static LiveProbe runProbe(OpenAiChatModel chatModel, Prompt prompt) {
        List<ChatResponse> chunks = new ArrayList<>();
        List<Map<String, Object>> chunkDiagnostics = new ArrayList<>();
        Map<String, StringBuilder> cumulativeById = new LinkedHashMap<>();
        AtomicInteger sequence = new AtomicInteger();
        long startedAt = System.nanoTime();
        chatModel.stream(prompt)
                .doOnNext(chunk -> {
                    int seq = sequence.incrementAndGet();
                    chunks.add(chunk);
                    chunkDiagnostics.add(describeChunk(seq, chunk, cumulativeById,
                            (System.nanoTime() - startedAt) / 1_000_000L));
                })
                .blockLast(Duration.ofSeconds(180));
        long streamMillis = (System.nanoTime() - startedAt) / 1_000_000L;

        List<Map<String, Object>> aggregatorDeltas = new ArrayList<>();
        ChatResponse aggregated = LlmStreamAggregator.aggregate(Flux.fromIterable(chunks), 120, null,
                delta -> delta.toolCalls().forEach(call -> {
                    Map<String, Object> item = new LinkedHashMap<>();
                    item.put("toolCallId", call.toolCallId());
                    item.put("toolName", call.toolName());
                    item.put("deltaLength", call.argumentsDelta() == null ? 0 : call.argumentsDelta().length());
                    aggregatorDeltas.add(item);
                }));

        Map<String, List<Integer>> framesPerCall = new LinkedHashMap<>();
        for (Map<String, Object> item : aggregatorDeltas) {
            String id = String.valueOf(item.get("toolCallId"));
            framesPerCall.computeIfAbsent(id, key -> new ArrayList<>()).add((Integer) item.get("deltaLength"));
        }

        AssistantMessage output = aggregated.getResult().getOutput();
        List<Map<String, Object>> finalCalls = new ArrayList<>();
        for (AssistantMessage.ToolCall call : output.getToolCalls()) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("toolCallId", call.id());
            item.put("toolName", call.name());
            item.put("argumentsLength", call.arguments() == null ? 0 : call.arguments().length());
            item.put("argumentsSha256", sha256(call.arguments()));
            finalCalls.add(item);
        }
        return new LiveProbe(chunks, chunkDiagnostics, streamMillis, framesPerCall,
                aggregatorDeltas, finalCalls, output);
    }

    private static OpenAiChatModel defaultChatModel() {
        OpenAiApi api = OpenAiApi.builder()
                .baseUrl(System.getProperty("t160.baseUrl", DEFAULT_BASE_URL))
                .apiKey(apiKey())
                .completionsPath("/v1/chat/completions")
                .build();
        return OpenAiChatModel.builder()
                .openAiApi(api)
                .defaultOptions(OpenAiChatOptions.builder()
                        .model(System.getProperty("t160.model", DEFAULT_MODEL)).build())
                .build();
    }

    private static OpenAiChatModel fixedChatModel() {
        String baseUrl = System.getProperty("t160.baseUrl", DEFAULT_BASE_URL);
        String model = System.getProperty("t160.model", DEFAULT_MODEL);
        LlmModelConfig config = LlmModelConfig.builder()
                .provider("magpie-workbuddy")
                .baseUrl(baseUrl)
                .apiKey(apiKey())
                .interfacePath("/v1/chat/completions")
                .model(model)
                .temperature(0.2)
                .maxTokens(2048)
                .parallelToolCalls(true)
                .build();
        return new SpringAiLlmChatModelFactory().create(
                LlmResolvedModel.builder().alias("workbuddy-chat").config(config).build(),
                LlmTimeouts.resolve(config, 600, 10, 600));
    }

    /** 默认 skipped；显式 -Dt160.live=true 或 T160_LIVE=true 才访问真实网关。 */
    static boolean liveEnabled() {
        String property = System.getProperty("t160.live", "");
        String env = System.getenv().getOrDefault("T160_LIVE", "");
        return "true".equalsIgnoreCase(property) || "true".equalsIgnoreCase(env);
    }

    /** 双保险：即使 runner 未生效，也在任何网络/模型调用前中止。 */
    private static void assumeLiveEnabled() {
        Assume.assumeTrue("T-160 live test skipped: set -Dt160.live=true or T160_LIVE=true",
                liveEnabled());
    }

    /** 密钥只从环境读取，不内置默认值。 */
    private static String apiKey() {
        return System.getenv().getOrDefault("MAGPIE_GATEWAY_KEY", "");
    }

    private static Prompt buildPrompt() {
        OpenAiChatOptions options = OpenAiChatOptions.builder()
                .model(System.getProperty("t160.model", DEFAULT_MODEL))
                .temperature(0.2)
                .maxTokens(2048)
                .tools(List.of(new OpenAiApi.FunctionTool(new OpenAiApi.FunctionTool.Function(
                        "把文本写入工作区文件",
                        "workspace_write",
                        Map.of("type", "object",
                                "properties", Map.of(
                                        "path", Map.of("type", "string", "description", "相对路径"),
                                        "content", Map.of("type", "string", "description", "文件正文")),
                                "required", List.of("path", "content")),
                        Boolean.FALSE))))
                .internalToolExecutionEnabled(Boolean.FALSE)
                .parallelToolCalls(Boolean.TRUE)
                .build();
        return new Prompt(List.of(new UserMessage(PROMPT)), options);
    }

    private static void writeReport(String fileName, String probeName, LiveProbe probe) throws Exception {
        Map<String, Object> report = new LinkedHashMap<>();
        report.put("probe", probeName);
        report.put("baseUrl", System.getProperty("t160.baseUrl", DEFAULT_BASE_URL));
        report.put("modelRequested", System.getProperty("t160.model", DEFAULT_MODEL));
        report.put("streamMillis", probe.streamMillis());
        report.put("springAiChunkCount", probe.chunks().size());
        report.put("springAiChunks", probe.chunkDiagnostics());
        report.put("aggregatorDeltaCount", probe.aggregatorDeltas().size());
        report.put("aggregatorDeltaFramesPerToolCall", probe.framesPerCall());
        report.put("aggregatorDeltas", probe.aggregatorDeltas());
        report.put("finalToolCalls", probe.finalCalls());
        report.put("finalContentLength", probe.output().getText() == null ? 0 : probe.output().getText().length());

        Path evidenceDir = Path.of(System.getProperty("t160.evidenceDir",
                "D:/JavaStudy/ai-agent-station-study/docs/evidence/T-20261213-160"));
        Files.createDirectories(evidenceDir);
        Files.writeString(evidenceDir.resolve(fileName), toPrettyJson(report), StandardCharsets.UTF_8);
    }

    private record LiveProbe(List<ChatResponse> chunks, List<Map<String, Object>> chunkDiagnostics,
                             long streamMillis, Map<String, List<Integer>> framesPerCall,
                             List<Map<String, Object>> aggregatorDeltas,
                             List<Map<String, Object>> finalCalls, AssistantMessage output) {
    }

    private static Map<String, Object> describeChunk(int sequence, ChatResponse chunk,
                                                     Map<String, StringBuilder> cumulativeById,
                                                     long atMillis) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("seq", sequence);
        item.put("atMillis", atMillis);
        Generation generation = chunk.getResult();
        item.put("finishReason", generation == null || generation.getMetadata() == null
                ? null : generation.getMetadata().getFinishReason());
        if (generation == null || generation.getOutput() == null) {
            item.put("toolCalls", List.of());
            return item;
        }
        AssistantMessage output = generation.getOutput();
        item.put("contentLength", output.getText() == null ? 0 : output.getText().length());
        Object reasoning = output.getMetadata() == null ? null : output.getMetadata().get("reasoningContent");
        item.put("reasoningLength", reasoning == null ? 0 : String.valueOf(reasoning).length());
        List<Map<String, Object>> calls = new ArrayList<>();
        for (AssistantMessage.ToolCall call : output.getToolCalls()) {
            Map<String, Object> callItem = new LinkedHashMap<>();
            callItem.put("id", call.id());
            callItem.put("idPresent", call.id() != null && !call.id().isEmpty());
            callItem.put("name", call.name());
            callItem.put("namePresent", call.name() != null && !call.name().isEmpty());
            int argsLength = call.arguments() == null ? 0 : call.arguments().length();
            callItem.put("argumentsLength", argsLength);
            String key = call.id() != null && !call.id().isEmpty() ? call.id() : "pending";
            StringBuilder cumulative = cumulativeById.computeIfAbsent(key, ignored -> new StringBuilder());
            String relation;
            if (argsLength == 0) {
                relation = "empty";
            } else if (cumulative.length() == 0) {
                relation = "first";
            } else if (call.arguments().equals(cumulative.toString())) {
                relation = "equal";
            } else if (call.arguments().startsWith(cumulative.toString())) {
                relation = "cumulative";
            } else {
                relation = "fragment";
            }
            callItem.put("relationToPrevious", relation);
            cumulative.append(call.arguments() == null ? "" : call.arguments());
            callItem.put("cumulativeLength", cumulative.length());
            calls.add(callItem);
        }
        item.put("toolCalls", calls);
        return item;
    }

    private static String sha256(String value) {
        if (value == null) {
            return null;
        }
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] hash = digest.digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (byte b : hash) {
                hex.append(String.format("%02x", b));
            }
            return hex.toString();
        } catch (Exception failure) {
            throw new IllegalStateException(failure);
        }
    }

    private static String toPrettyJson(Object value) throws Exception {
        com.fasterxml.jackson.databind.ObjectMapper mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        return mapper.writerWithDefaultPrettyPrinter().writeValueAsString(value);
    }
}
