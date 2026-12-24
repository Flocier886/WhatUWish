package com.flocier.test.domain.llm;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import com.flocier.domain.agent.execute.react.step.factory.DefaultReactWorkflowStrategyFactory;
import com.flocier.domain.agent.file.ConversationRunInputRecorder;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.domain.agent.runtime.LlmRuntimeDependencies;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopControlRepository;
import com.flocier.domain.agent.runtime.desktopcontrol.DesktopSessionPort;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.memory.MemoryFacade;
import com.flocier.domain.agent.runtime.memory.working.SessionWorkingMemoryRepository;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import com.flocier.domain.agent.runtime.RuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.RunCancellationToken;
import com.flocier.domain.agent.runtime.agent.RunCancelledException;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.react.prompt.ReactPromptTemplateRenderer;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolRunner;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.llm.DomainMessageConverter;
import com.flocier.domain.agent.runtime.llm.LlmCallCancellation;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.LlmModelConfig;
import com.flocier.domain.agent.runtime.llm.LlmResponseMapper;
import com.flocier.domain.agent.runtime.llm.LlmSettings;
import com.flocier.domain.agent.runtime.llm.LLM;
import com.flocier.domain.agent.runtime.llm.LlmExecutor;
import com.flocier.domain.agent.runtime.llm.LlmSettingsRegistry;
import com.flocier.domain.agent.runtime.llm.OpenAiChatOptionsFactory;
import com.flocier.domain.agent.runtime.memory.injection.SessionContextCompactionService;
import com.flocier.domain.agent.runtime.llm.YamlLlmModelResolver;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskExecutor;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.infrastructure.adapter.port.SpringAiLlmChatModelFactory;
import com.sun.net.httpserver.HttpServer;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.ai.chat.prompt.Prompt;
import org.springframework.ai.openai.OpenAiChatModel;
import org.springframework.ai.openai.OpenAiChatOptions;
import org.springframework.ai.openai.api.OpenAiApi;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.client.RestClient;

import java.net.InetSocketAddress;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * T-51 S2 返工证据：真实阻塞 HTTP 调用在取消后 5s 内退出。
 *
 * <p>本地 HTTP 服务故意阻塞 60s；模型调用走与生产相同的 JdkClientHttpRequestFactory。
 * 测试不使用 mock 的 ChatModel，也不等待 600s 超时。</p>
 */
public class LlmHttpCancellationTest {

    @Test
    public void shouldAbortBlockingHttpCallWithinFiveSeconds() throws Exception {
        CountDownLatch requestReceived = new CountDownLatch(1);
        HttpServer server = slowServer(requestReceived);

        ExecutorService caller = Executors.newSingleThreadExecutor(runnable -> {
            Thread thread = new Thread(runnable, "llm-cancellation-caller");
            thread.setDaemon(true);
            return thread;
        });
        TestToken token = new TestToken();
        try {
            OpenAiChatModel model = buildModel(server.getAddress().getPort());
            long started = System.nanoTime();
            Future<?> call = caller.submit(() ->
                    LlmCallCancellation.call(token, () -> model.call(new Prompt("请等待 60 秒"))));

            Assert.assertTrue("阻塞请求必须已到达本地服务", requestReceived.await(5, TimeUnit.SECONDS));
            token.cancel();

            try {
                call.get(5, TimeUnit.SECONDS);
                Assert.fail("取消后调用不应正常返回");
            } catch (ExecutionException failure) {
                Assert.assertTrue("取消必须抛出 RunCancelledException，实际=" + failure.getCause(),
                        failure.getCause() instanceof RunCancelledException);
            }
            long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
            Assert.assertTrue("取消必须在 5s 内完成，实际 " + elapsedMs + "ms", elapsedMs < 5_000L);
        } finally {
            caller.shutdownNow();
            server.stop(0);
        }
    }

    @Test
    public void shouldCancelToolAskThroughRealExecutorWithinFiveSeconds() throws Exception {
        CountDownLatch requestReceived = new CountDownLatch(1);
        HttpServer server = slowServer(requestReceived);
        ExecutorService caller = Executors.newSingleThreadExecutor(runnable -> {
            Thread thread = new Thread(runnable, "toolask-cancellation-caller");
            thread.setDaemon(true);
            return thread;
        });
        TestToken token = new TestToken();
        try {
            ToolAskExecutor executor = toolAskExecutor(server.getAddress().getPort());
            ToolAskRequest request = ToolAskRequest.builder()
                    .model("slow")
                    .messages(List.of(LlmMessage.builder()
                            .role(LlmMessageRole.USER).content("请等待 60 秒").build()))
                    .toolDefinitions(Map.of())
                    .currentStep(1)
                    .maxStep(5)
                    .build();

            long started = System.nanoTime();
            Future<?> call = caller.submit(() -> executor.execute(request, token));
            Assert.assertTrue("阻塞请求必须已到达本地服务", requestReceived.await(5, TimeUnit.SECONDS));
            token.cancel();

            try {
                call.get(5, TimeUnit.SECONDS);
                Assert.fail("取消后 ToolAskExecutor 不应正常返回");
            } catch (ExecutionException failure) {
                Assert.assertTrue("取消必须抛出 RunCancelledException，实际=" + failure.getCause(),
                        failure.getCause() instanceof RunCancelledException);
            }
            long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
            Assert.assertTrue("ToolAskExecutor 取消必须在 5s 内完成，实际 " + elapsedMs + "ms",
                    elapsedMs < 5_000L);
        } finally {
            caller.shutdownNow();
            server.stop(0);
        }
    }

    @Test
    public void shouldCancelRealReActThinkWithinFiveSeconds() throws Exception {
        CountDownLatch requestReceived = new CountDownLatch(1);
        HttpServer server = slowServer(requestReceived);
        ExecutorService caller = Executors.newSingleThreadExecutor(runnable -> {
            Thread thread = new Thread(runnable, "react-llm-cancellation-caller");
            thread.setDaemon(true);
            return thread;
        });
        TestToken token = new TestToken();
        try {
            ReActAgent agent = reActAgent(server.getAddress().getPort());
            AgentContext context = AgentContext.builder()
                    .requestId("request-llm-cancel")
                    .sessionId("session-llm-cancel")
                    .query("请等待 60 秒")
                    .task("请等待 60 秒")
                    .maxStep(3)
                    .build();
            context.setToolCollection(new ToolCollection(List.of()));
            context.setCancellationToken(token);

            long started = System.nanoTime();
            Future<?> run = caller.submit(() -> agent.run(context));
            Assert.assertTrue("阻塞请求必须已到达本地服务", requestReceived.await(5, TimeUnit.SECONDS));
            token.cancel();

            try {
                run.get(5, TimeUnit.SECONDS);
                Assert.fail("取消后 ReActAgent.run 不应正常返回");
            } catch (ExecutionException failure) {
                Assert.assertTrue("取消必须抛出 RunCancelledException，实际=" + failure.getCause(),
                        failure.getCause() instanceof RunCancelledException);
            }
            long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
            Assert.assertTrue("ReActAgent 取消必须在 5s 内完成，实际 " + elapsedMs + "ms",
                    elapsedMs < 5_000L);
        } finally {
            caller.shutdownNow();
            server.stop(0);
        }
    }

    @Test
    public void shouldRecordCancelledRunTerminalWithinFiveSeconds() throws Exception {
        CountDownLatch requestReceived = new CountDownLatch(1);
        HttpServer server = slowServer(requestReceived);
        ExecutorService caller = Executors.newSingleThreadExecutor(runnable -> {
            Thread thread = new Thread(runnable, "run-terminal-cancellation-caller");
            thread.setDaemon(true);
            return thread;
        });
        TestToken token = new TestToken();
        try {
            ReActAgent agent = reActAgent(server.getAddress().getPort());
            LedgerFactService ledger = Mockito.mock(LedgerFactService.class);
            ReactAgentWorkflowExecuteStrategy strategy = workflowStrategy(agent, ledger);
            AgentContext context = AgentContext.builder()
                    .requestId("request-run-terminal-cancel")
                    .sessionId("session-run-terminal-cancel")
                    .query("请等待 60 秒")
                    .task("请等待 60 秒")
                    .maxStep(3)
                    .build();
            context.setToolCollection(new ToolCollection(List.of()));
            context.setCancellationToken(token);

            long started = System.nanoTime();
            Future<?> run = caller.submit(() -> {
                try {
                    strategy.execute(command(), context);
                } catch (Exception failure) {
                    throw new IllegalStateException(failure);
                }
            });
            Assert.assertTrue("阻塞请求必须已到达本地服务", requestReceived.await(5, TimeUnit.SECONDS));
            token.cancel();

            try {
                run.get(5, TimeUnit.SECONDS);
                Assert.fail("取消后工作流不应正常返回");
            } catch (ExecutionException failure) {
                Throwable cause = failure.getCause();
                if (cause instanceof IllegalStateException && cause.getCause() != null) {
                    cause = cause.getCause();
                }
                Assert.assertTrue("取消必须抛出 RunCancelledException，实际=" + cause,
                        cause instanceof RunCancelledException);
            }
            long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
            Assert.assertTrue("Run 终态必须在 5s 内收敛，实际 " + elapsedMs + "ms", elapsedMs < 5_000L);
            Mockito.verify(ledger).recordRunFinished(Mockito.same(context), Mockito.eq("CANCELLED"),
                    Mockito.any(), Mockito.eq("RUN_CANCELLED"), Mockito.eq("用户已停止运行"));
        } finally {
            caller.shutdownNow();
            server.stop(0);
        }
    }

    @SuppressWarnings("unchecked")
    private ReactAgentWorkflowExecuteStrategy workflowStrategy(ReActAgent agent, LedgerFactService ledger)
            throws Exception {
        StrategyHandler<ExecuteCommandEntity, DefaultReactWorkflowStrategyFactory.DynamicContext, String> handler =
                Mockito.mock(StrategyHandler.class);
        Mockito.when(handler.apply(Mockito.any(), Mockito.any())).thenAnswer(invocation -> {
            DefaultReactWorkflowStrategyFactory.DynamicContext dynamicContext = invocation.getArgument(1);
            return agent.run(dynamicContext.getAgentContext());
        });
        DefaultReactWorkflowStrategyFactory factory = Mockito.mock(DefaultReactWorkflowStrategyFactory.class);
        Mockito.when(factory.workflowStrategyHandler()).thenReturn(handler);
        RunWorkspaceService workspace = Mockito.mock(RunWorkspaceService.class);
        Mockito.when(workspace.prepare(Mockito.any(), Mockito.any())).thenReturn(List.of());
        Mockito.when(workspace.hasFiles(Mockito.any())).thenReturn(false);
        MemoryFacade memoryFacade = Mockito.mock(MemoryFacade.class);
        Mockito.when(memoryFacade.buildMemoryPrompt(Mockito.anyString(), Mockito.any(), Mockito.anyString()))
                .thenReturn(null);

        ReactAgentWorkflowExecuteStrategy strategy = new ReactAgentWorkflowExecuteStrategy();
        ReflectionTestUtils.setField(strategy, "defaultReactWorkflowStrategyFactory", factory);
        ReflectionTestUtils.setField(strategy, "ledgerFactService", ledger);
        ReflectionTestUtils.setField(strategy, "memoryFacade", memoryFacade);
        ReflectionTestUtils.setField(strategy, "workingMemoryRepository", Mockito.mock(SessionWorkingMemoryRepository.class));
        ReflectionTestUtils.setField(strategy, "desktopControlRepository", Mockito.mock(DesktopControlRepository.class));
        ReflectionTestUtils.setField(strategy, "desktopSessionPort", Mockito.mock(DesktopSessionPort.class));
        ReflectionTestUtils.setField(strategy, "runtimeEventPublisher", Mockito.mock(RuntimeEventPublisher.class));
        ReflectionTestUtils.setField(strategy, "conversationRunInputRecorder", Mockito.mock(ConversationRunInputRecorder.class));
        ReflectionTestUtils.setField(strategy, "runWorkspaceService", workspace);
        ReflectionTestUtils.setField(strategy, "skillReviewService", null);
        ReflectionTestUtils.setField(strategy, "workingMemoryEnabled", false);
        return strategy;
    }

    private ExecuteCommandEntity command() {
        return ExecuteCommandEntity.builder()
                .aiAgentId("react-runtime")
                .sessionId("session-run-terminal-cancel")
                .message("请等待 60 秒")
                .maxStep(3)
                .build();
    }

    private ReActAgent reActAgent(int port) {
        LlmModelConfig modelConfig = LlmModelConfig.builder()
                .provider("local")
                .model("slow-model")
                .baseUrl("http://127.0.0.1:" + port)
                .apiKey("test-key")
                .interfacePath("/v1/chat/completions")
                .timeoutSeconds(120)
                .build();
        LlmSettings settings = LlmSettings.builder()
                .defaultModel("slow")
                .models(Map.of("slow", modelConfig))
                .build();
        LlmRuntimeDependencies dependencies = new LlmRuntimeDependencies(
                new LlmSettingsRegistry(settings),
                new YamlLlmModelResolver(new SpringAiLlmChatModelFactory()),
                new OpenAiChatOptionsFactory(),
                new DomainMessageConverter(),
                new LlmResponseMapper());
        LedgerFactService ledger = Mockito.mock(LedgerFactService.class);
        LLM llm = new LLM(new LlmExecutor(dependencies, ledger), new ToolAskExecutor(dependencies, ledger));

        ReactorConfig reactorConfig = new ReactorConfig();
        ReflectionTestUtils.setField(reactorConfig, "reactModelName", "slow");
        RuntimeDependencies runtimeDependencies = Mockito.mock(RuntimeDependencies.class);
        Mockito.when(runtimeDependencies.reactorConfig()).thenReturn(reactorConfig);
        SessionContextCompactionService compaction = Mockito.mock(SessionContextCompactionService.class);
        Mockito.when(compaction.applyIfNeeded(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any(),
                        Mockito.any(), Mockito.any(), Mockito.anyList()))
                .thenAnswer(invocation -> invocation.getArgument(6));

        ReActAgent agent = new ReActAgent();
        ReflectionTestUtils.setField(agent, "llm", llm);
        ReflectionTestUtils.setField(agent, "runtimeDependencies", runtimeDependencies);
        ReflectionTestUtils.setField(agent, "promptTemplateRenderer", new ReactPromptTemplateRenderer());
        ReflectionTestUtils.setField(agent, "toolRunner", Mockito.mock(ToolRunner.class));
        ReflectionTestUtils.setField(agent, "contextCompactionService", compaction);
        return agent;
    }

    private ToolAskExecutor toolAskExecutor(int port) {
        LlmModelConfig modelConfig = LlmModelConfig.builder()
                .provider("local")
                .model("slow-model")
                .baseUrl("http://127.0.0.1:" + port)
                .apiKey("test-key")
                .interfacePath("/v1/chat/completions")
                .timeoutSeconds(120)
                .build();
        LlmSettings settings = LlmSettings.builder()
                .defaultModel("slow")
                .models(Map.of("slow", modelConfig))
                .build();
        LlmRuntimeDependencies dependencies = new LlmRuntimeDependencies(
                new LlmSettingsRegistry(settings),
                new YamlLlmModelResolver(new SpringAiLlmChatModelFactory()),
                new OpenAiChatOptionsFactory(),
                new DomainMessageConverter(),
                new LlmResponseMapper());
        return new ToolAskExecutor(dependencies, Mockito.mock(LedgerFactService.class));
    }

    private HttpServer slowServer(CountDownLatch requestReceived) throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            requestReceived.countDown();
            try {
                Thread.sleep(60_000L);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                exchange.close();
                return;
            }
            byte[] body = ("{\"id\":\"slow-1\",\"object\":\"chat.completion\",\"created\":1,"
                    + "\"model\":\"slow-model\",\"choices\":[{\"index\":0,\"message\":"
                    + "{\"role\":\"assistant\",\"content\":\"done\"},\"finish_reason\":\"stop\"}],"
                    + "\"usage\":{\"prompt_tokens\":1,\"completion_tokens\":1,\"total_tokens\":2}}")
                    .getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.setExecutor(Executors.newCachedThreadPool(runnable -> {
            Thread thread = new Thread(runnable, "slow-llm-server");
            thread.setDaemon(true);
            return thread;
        }));
        server.start();
        return server;
    }

    private OpenAiChatModel buildModel(int port) {
        HttpClient httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(5))
                .build();
        JdkClientHttpRequestFactory requestFactory = new JdkClientHttpRequestFactory(httpClient);
        requestFactory.setReadTimeout(Duration.ofSeconds(120));
        OpenAiApi api = OpenAiApi.builder()
                .baseUrl("http://127.0.0.1:" + port)
                .apiKey("test-key")
                .completionsPath("/v1/chat/completions")
                .restClientBuilder(RestClient.builder().requestFactory(requestFactory))
                .build();
        return OpenAiChatModel.builder()
                .openAiApi(api)
                .defaultOptions(OpenAiChatOptions.builder().model("slow-model").build())
                .build();
    }

    private static final class TestToken implements RunCancellationToken {
        private final AtomicBoolean cancelled = new AtomicBoolean();
        private final List<Runnable> listeners = new ArrayList<>();

        @Override
        public boolean isCancelled() {
            return cancelled.get();
        }

        @Override
        public void onCancel(Runnable listener) {
            if (listener == null) {
                return;
            }
            synchronized (this) {
                if (!cancelled.get()) {
                    listeners.add(listener);
                    return;
                }
            }
            listener.run();
        }

        private void cancel() {
            List<Runnable> snapshot;
            synchronized (this) {
                if (!cancelled.compareAndSet(false, true)) {
                    return;
                }
                snapshot = new ArrayList<>(listeners);
                listeners.clear();
            }
            for (Runnable listener : snapshot) {
                listener.run();
            }
        }
    }
}
