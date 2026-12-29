package com.flocier.test.domain.llm;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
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
import com.flocier.domain.agent.runtime.llm.OpenAiChatOptionsFactory;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskExecutor;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import org.junit.After;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;
import org.slf4j.LoggerFactory;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.metadata.ChatGenerationMetadata;
import org.springframework.ai.chat.metadata.ChatResponseMetadata;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatModel;
import reactor.core.publisher.Flux;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * T-20261229-513：ToolAskExecutor 每步安全诊断日志。
 *
 * <p>成功步骤必须带 stepNo/model/scene/finishReason/toolCallCount/contentLength/reasoningLength/durationMs；
 * 不输出正文、reasoning 原文、工具参数、prompt、token 或密钥；null/缺失如实记录而不伪造。</p>
 */
public class ToolAskExecutorDiagnosticLogTest {

    private static final String SENSITIVE_CONTENT = "SENSITIVE_CONTENT_9c2a";
    private static final String SENSITIVE_REASONING = "SENSITIVE_REASONING_4f1b";
    private static final String SENSITIVE_ARGUMENT = "SENSITIVE_ARG_7b3d";
    private static final String SENSITIVE_API_KEY = "SENSITIVE_API_KEY_5a9c";
    private static final String SENSITIVE_PROMPT = "SENSITIVE_PROMPT_2e8a";

    private Logger executorLogger;
    private ListAppender<ILoggingEvent> appender;
    private Level previousLevel;

    @Before
    public void attachAppender() {
        executorLogger = (Logger) LoggerFactory.getLogger(ToolAskExecutor.class);
        appender = new ListAppender<>();
        appender.start();
        previousLevel = executorLogger.getLevel();
        executorLogger.setLevel(Level.INFO);
        executorLogger.addAppender(appender);
    }

    @After
    public void detachAppender() {
        executorLogger.detachAppender(appender);
        executorLogger.setLevel(previousLevel);
        appender.stop();
    }

    @Test
    public void logsSafeStepDiagnosticsWithContentAndToolCalls() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        when(primary.stream(any(Prompt.class))).thenReturn(Flux.just(
                chunk(SENSITIVE_CONTENT, null, null, null),
                chunk("", null, toolCall("call-1", "workspace_read", ""), null),
                chunk("", null, toolCall("", "", "{\"path\":\"" + SENSITIVE_ARGUMENT + "\"}"), null),
                chunk("", SENSITIVE_REASONING, null, null),
                chunk("", null, null, "TOOL_CALLS")));
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);

        ToolAskResponse result = executor(primary, ledger)
                .execute(request("react_tool_ask", 3));

        Assert.assertEquals(SENSITIVE_CONTENT, result.getThought());
        Assert.assertEquals(SENSITIVE_REASONING, result.getReasoning());
        Assert.assertEquals(1, result.getToolCalls().size());
        Assert.assertEquals("{\"path\":\"" + SENSITIVE_ARGUMENT + "\"}",
                result.getToolCalls().get(0).getFunction().getArguments());

        List<ILoggingEvent> completed = completedLogs();
        Assert.assertEquals("每个成功步骤只应有一条 completed 诊断日志", 1, completed.size());
        String message = completed.get(0).getFormattedMessage();
        Assert.assertTrue(message.contains("stepNo=3,"));
        Assert.assertTrue(message.contains("model=primary-model,"));
        Assert.assertTrue(message.contains("scene=react_tool_ask,"));
        Assert.assertTrue(message.contains("finishReason=TOOL_CALLS,"));
        Assert.assertTrue(message.contains("completed=false,"));
        Assert.assertTrue(message.contains("toolCallCount=1,"));
        Assert.assertEquals(String.valueOf(SENSITIVE_CONTENT.length()),
                field(message, "contentLength"));
        Assert.assertEquals(String.valueOf(SENSITIVE_REASONING.length()),
                field(message, "reasoningLength"));
        long durationMs = Long.parseLong(field(message, "durationMs"));
        Assert.assertTrue("durationMs 必须是非负整数，实际=" + durationMs, durationMs >= 0);
        assertRedacted();
    }

    @Test
    public void logsZeroContentLengthForToolOnlyRound() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        when(primary.stream(any(Prompt.class))).thenReturn(Flux.just(
                chunk("", null, toolCall("call-1", "workspace_read", ""), null),
                chunk("", null, toolCall("", "", "{\"path\":\"a\"}"), null),
                chunk("", null, null, "TOOL_CALLS")));
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);

        ToolAskResponse result = executor(primary, ledger)
                .execute(request("react_tool_ask", 7));

        Assert.assertNull("空正文保持空，不伪造", result.getThought());
        String message = singleCompletedMessage();
        Assert.assertTrue(message.contains("stepNo=7,"));
        Assert.assertTrue(message.contains("toolCallCount=1,"));
        Assert.assertEquals("0", field(message, "contentLength"));
        Assert.assertEquals("0", field(message, "reasoningLength"));
        Assert.assertEquals("false", field(message, "completed"));
        assertRedacted();
    }

    @Test
    public void logsMissingSceneAndNullFinishReasonAsNullInsteadOfFabricating() {
        OpenAiChatModel primary = Mockito.mock(OpenAiChatModel.class);
        when(primary.stream(any(Prompt.class))).thenReturn(Flux.just(chunk("", null, null, "")));
        when(primary.call(any(Prompt.class))).thenReturn(new ChatResponse(
                List.of(new Generation(new AssistantMessage(""),
                        ChatGenerationMetadata.builder().finishReason(null).build())),
                ChatResponseMetadata.builder().id("chatcmpl-null").model("primary-model").build()));
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);

        executor(primary, ledger).execute(request(null, 9));

        String message = singleCompletedMessage();
        Assert.assertTrue("缺失 scene 如实记录为 null，实际=" + message,
                message.contains("scene=null,"));
        Assert.assertTrue("null finishReason 如实记录，实际=" + message,
                message.contains("finishReason=null,"));
        Assert.assertTrue(message.contains("completed=true,"));
        Assert.assertEquals("0", field(message, "contentLength"));
        Assert.assertEquals("0", field(message, "reasoningLength"));
        assertRedacted();
    }

    private void assertRedacted() {
        String allLogs = appender.list.stream()
                .map(ILoggingEvent::getFormattedMessage)
                .collect(Collectors.joining("\n"));
        Assert.assertFalse("诊断日志不得包含正文", allLogs.contains(SENSITIVE_CONTENT));
        Assert.assertFalse("诊断日志不得包含 reasoning 原文", allLogs.contains(SENSITIVE_REASONING));
        Assert.assertFalse("诊断日志不得包含工具参数", allLogs.contains(SENSITIVE_ARGUMENT));
        Assert.assertFalse("诊断日志不得包含提示词", allLogs.contains(SENSITIVE_PROMPT));
        Assert.assertFalse("诊断日志不得包含 API key", allLogs.contains(SENSITIVE_API_KEY));
    }

    private String singleCompletedMessage() {
        List<ILoggingEvent> completed = completedLogs();
        Assert.assertEquals("每个成功步骤只应有一条 completed 诊断日志", 1, completed.size());
        return completed.get(0).getFormattedMessage();
    }

    private List<ILoggingEvent> completedLogs() {
        return appender.list.stream()
                .filter(event -> event.getFormattedMessage().startsWith("toolAsk completed,"))
                .toList();
    }

    private static String field(String message, String name) {
        String marker = name + "=";
        int start = message.indexOf(marker);
        Assert.assertTrue("日志缺少字段 " + name + "：" + message, start >= 0);
        int valueStart = start + marker.length();
        int end = message.indexOf(',', valueStart);
        return end < 0 ? message.substring(valueStart) : message.substring(valueStart, end);
    }

    private ToolAskExecutor executor(OpenAiChatModel primary, LedgerFactService ledger) {
        LlmModelResolver resolver = Mockito.mock(LlmModelResolver.class);
        when(resolver.resolve(any(LlmResolvedModel.class))).thenReturn(primary);
        LlmRuntimeDependencies dependencies = new LlmRuntimeDependencies(
                new LlmSettingsRegistry(singleModelSettings()),
                resolver,
                new OpenAiChatOptionsFactory(),
                new DomainMessageConverter(),
                new LlmResponseMapper());
        return new ToolAskExecutor(dependencies, ledger, RuntimeEventPublisher.noop());
    }

    private LlmSettings singleModelSettings() {
        Map<String, LlmModelConfig> models = new LinkedHashMap<>();
        models.put("primary", LlmModelConfig.builder()
                .model("primary-model")
                .baseUrl("https://primary.example.com")
                .apiKey(SENSITIVE_API_KEY)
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

    private ToolAskRequest request(String scene, int step) {
        Map<String, Object> attributes = new LinkedHashMap<>();
        if (scene != null) {
            attributes.put("scene", scene);
        }
        attributes.put("llmInvocationId", "inv-diag-log");
        attributes.put("sessionId", "session-diag-log");
        attributes.put("runId", "run-diag-log");
        attributes.put("requestId", "request-diag-log");
        attributes.put("agentId", "agent-diag-log");
        return ToolAskRequest.builder()
                .messages(List.of(LlmMessage.builder()
                        .role(LlmMessageRole.USER)
                        .content(SENSITIVE_PROMPT)
                        .build()))
                .toolDefinitions(Map.of())
                .currentStep(step)
                .maxStep(10)
                .attributes(attributes)
                .build();
    }

    private ChatResponse chunk(String content, String reasoning, AssistantMessage.ToolCall toolCall,
                               String finishReason) {
        Map<String, Object> properties = reasoning == null
                ? Map.of() : Map.of("reasoningContent", reasoning);
        AssistantMessage message = AssistantMessage.builder()
                .content(content)
                .properties(properties)
                .toolCalls(toolCall == null ? List.of() : List.of(toolCall))
                .build();
        return new ChatResponse(List.of(new Generation(message,
                ChatGenerationMetadata.builder()
                        .finishReason(finishReason == null ? "" : finishReason)
                        .build())));
    }

    private AssistantMessage.ToolCall toolCall(String id, String name, String arguments) {
        return new AssistantMessage.ToolCall(id, "function", name, arguments);
    }
}
