package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.RuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.react.ReActToolBatchExecutor;
import com.flocier.domain.agent.runtime.agent.react.SourceBoundaryPolicy;
import com.flocier.domain.agent.runtime.agent.react.prompt.ReactPromptTemplateRenderer;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.DefaultToolRunner;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.builtin.MaterialTool;
import com.flocier.domain.agent.runtime.agent.tool.builtin.WorkspaceFileTool;
import com.flocier.domain.agent.runtime.agent.tool.rich.RichToolRunner;
import com.flocier.domain.agent.runtime.artifact.delivery.WorkspaceArtifactDeliveryService;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.llm.LLM;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.domain.agent.runtime.memory.injection.SessionContextCompactionService;
import com.flocier.domain.agent.runtime.workspace.WorkspacePathRejectedException;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * T-20261216-278：同一步并行工具批次中来源边界拒绝锁存竞态的确定性回归。
 */
public class ReActAgentSourceBoundaryConcurrencyTest {

    @Test
    public void sameStepBoundaryRejectionBlocksExternalToolBeforeExecution() {
        Fixture fixture = new Fixture();
        ScriptedWorkspaceReadTool workspaceRead = new ScriptedWorkspaceReadTool(true, 120L);
        CountingTool webSearch = new CountingTool("web_search");
        AgentContext context = context("帮我阅读资料并搜索公开文档", List.of(workspaceRead, webSearch),
                "run-t278-same-step");
        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder().thought("先读路径再搜索")
                        .toolCalls(List.of(
                                call("call-read", "workspace_read", "{\"path\":\"../outside-secret.txt\"}"),
                                call("call-search", "web_search", "{\"query\":\"Spring Boot docs\"}")))
                        .build(),
                ToolAskResponse.builder().completed(true).thought("已拒绝外部替代").build());
        ReActToolBatchExecutor executor = new ReActToolBatchExecutor();
        try {
            ReActAgent agent = agent(llm, fixture, executor);

            Assert.assertEquals("已拒绝外部替代", agent.run(context));
        } finally {
            executor.shutdown();
        }

        Assert.assertEquals("越界 workspace_read 仍应执行并返回结构化拒绝", 1, workspaceRead.executions.get());
        Assert.assertEquals("同批 web_search 在锁存后必须无法执行", 0, webSearch.executions.get());
        Assert.assertTrue("同批结构化边界拒绝应锁存当前 Run", SourceBoundaryPolicy.isActive(context));

        List<ToolExecutionResult> results = context.getToolExecutionResults();
        Assert.assertEquals(2, results.size());
        ToolExecutionResult readResult = results.get(0);
        Assert.assertEquals("workspace_read", readResult.getToolName());
        Assert.assertFalse(readResult.isSuccess());
        Assert.assertEquals("workspace_error", readResult.getErrorCode());
        Map<?, ?> readStructured = (Map<?, ?>) readResult.getStructuredOutput();
        Assert.assertEquals(WorkspacePathRejectedException.BOUNDARY_REASON, readStructured.get("boundaryReason"));

        ToolExecutionResult searchResult = results.get(1);
        Assert.assertEquals("web_search", searchResult.getToolName());
        Assert.assertFalse(searchResult.isSuccess());
        Assert.assertEquals("failed", searchResult.getStatus());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                searchResult.getErrorCode());
        Map<?, ?> searchStructured = (Map<?, ?>) searchResult.getStructuredOutput();
        Assert.assertEquals(Boolean.TRUE, searchStructured.get("policyBlocked"));
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                searchStructured.get("errorCode"));
        Assert.assertTrue(searchResult.getLlmObservation().startsWith("tool_ok=false"));
        Assert.assertTrue(searchResult.getLlmObservation().contains("上传"));

        ArgumentCaptor<ToolAskRequest> requests = ArgumentCaptor.forClass(ToolAskRequest.class);
        Mockito.verify(llm, Mockito.times(2)).toolAsk(requests.capture());
        List<?> toolMessages = requests.getAllValues().get(1).getMessages().stream()
                .filter(message -> message.getRole() == LlmMessageRole.TOOL)
                .toList();
        Assert.assertEquals(List.of("call-read", "call-search"),
                toolMessages.stream().map(message -> ((com.flocier.domain.agent.runtime.llm.LlmMessage) message)
                        .getToolCallId()).toList());
        Assert.assertTrue(toolMessages.stream().anyMatch(message -> message.toString().contains("call-search")));

        List<RuntimeEventDraft> toolStarted = fixture.events.stream()
                .filter(event -> event.getEventType() == RuntimeEventType.TOOL_STARTED).toList();
        List<com.flocier.domain.agent.runtime.event.ToolResultPayload> toolResults = fixture.events.stream()
                .filter(event -> event.getEventType() == RuntimeEventType.TOOL_RESULT)
                .map(event -> (com.flocier.domain.agent.runtime.event.ToolResultPayload) event.getPayload())
                .toList();
        Assert.assertEquals("两个工具调用都必须保持 TOOL_STARTED 审计事实", 2, toolStarted.size());
        Assert.assertEquals("两个工具调用都必须保持 TOOL_RESULT 配对", 2, toolResults.size());
        com.flocier.domain.agent.runtime.event.ToolResultPayload blockedEvent = toolResults.stream()
                .filter(payload -> "web_search".equals(payload.getToolName()))
                .findFirst().orElseThrow();
        Assert.assertEquals("FAILED", blockedEvent.getStatus());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                blockedEvent.getErrorCode());
        Assert.assertEquals("已阻止：来源边界策略", blockedEvent.getResultSummary());
    }

    @Test
    public void reversedOrderBatchStillBlocksExternalToolWithoutChangingResultOrder() {
        Fixture fixture = new Fixture();
        ScriptedWorkspaceReadTool workspaceRead = new ScriptedWorkspaceReadTool(true, 120L);
        CountingTool webSearch = new CountingTool("web_search");
        AgentContext context = context("帮我阅读资料并搜索公开文档", List.of(workspaceRead, webSearch),
                "run-t278-reversed");
        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder().thought("模型先列外部再读工作区")
                        .toolCalls(List.of(
                                call("call-search", "web_search", "{\"query\":\"Spring Boot docs\"}"),
                                call("call-read", "workspace_read", "{\"path\":\"../outside-secret.txt\"}")))
                        .build(),
                ToolAskResponse.builder().completed(true).thought("已拒绝外部替代").build());
        ReActToolBatchExecutor executor = new ReActToolBatchExecutor();
        try {
            ReActAgent agent = agent(llm, fixture, executor);

            Assert.assertEquals("已拒绝外部替代", agent.run(context));
        } finally {
            executor.shutdown();
        }

        Assert.assertEquals(1, workspaceRead.executions.get());
        Assert.assertEquals("即使模型先给出 web_search，同批工作区拒绝也必须先锁存", 0,
                webSearch.executions.get());
        List<ToolExecutionResult> results = context.getToolExecutionResults();
        Assert.assertEquals(List.of("call-search", "call-read"),
                results.stream().map(ToolExecutionResult::getToolCallId).toList());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                results.get(0).getErrorCode());
        Assert.assertEquals("workspace_error", results.get(1).getErrorCode());
    }

    @Test
    public void legitimateWorkspaceReadAndWebSearchBatchControlStillSucceedsInOrder() {
        Fixture fixture = new Fixture();
        List<String> timeline = Collections.synchronizedList(new java.util.ArrayList<>());
        ScriptedWorkspaceReadTool workspaceRead =
                new ScriptedWorkspaceReadTool(false, 80L, timeline, "workspace_done");
        CountingTool webSearch = new CountingTool("web_search", timeline, "web_search_start");
        AgentContext context = context("帮我阅读工作区资料并搜索公开文档", List.of(workspaceRead, webSearch),
                "run-t278-legal-control");
        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder().thought("读合法文件并公开搜索")
                        .toolCalls(List.of(
                                call("call-read", "workspace_read", "{\"path\":\"inputs/report.txt\"}"),
                                call("call-search", "web_search", "{\"query\":\"Spring Boot docs\"}")))
                        .build(),
                ToolAskResponse.builder().completed(true).thought("已完成").build());
        ReActToolBatchExecutor executor = new ReActToolBatchExecutor();
        try {
            ReActAgent agent = agent(llm, fixture, executor);

            Assert.assertEquals("已完成", agent.run(context));
        } finally {
            executor.shutdown();
        }

        Assert.assertFalse("合法工作区读取不得锁存来源边界策略", SourceBoundaryPolicy.isActive(context));
        Assert.assertEquals(1, workspaceRead.executions.get());
        Assert.assertEquals("合法对照组的 web_search 仍应执行成功", 1, webSearch.executions.get());
        Assert.assertTrue(timeline.indexOf("workspace_done") < timeline.indexOf("web_search_start"));
        List<ToolExecutionResult> results = context.getToolExecutionResults();
        Assert.assertEquals(2, results.size());
        Assert.assertTrue(results.get(0).isSuccess());
        Assert.assertTrue(results.get(1).isSuccess());
        List<com.flocier.domain.agent.runtime.event.ToolResultPayload> toolResults = fixture.events.stream()
                .filter(event -> event.getEventType() == RuntimeEventType.TOOL_RESULT)
                .map(event -> (com.flocier.domain.agent.runtime.event.ToolResultPayload) event.getPayload())
                .toList();
        Assert.assertEquals(List.of("workspace_read", "web_search"),
                toolResults.stream().map(com.flocier.domain.agent.runtime.event.ToolResultPayload::getToolName)
                        .toList());
    }

    @Test
    public void materialToolBoundaryRejectionAlsoBlocksSameStepExternalTool() {
        Fixture fixture = new Fixture();
        BoundaryRejectingMaterialTool material = new BoundaryRejectingMaterialTool();
        CountingTool webSearch = new CountingTool("web_search");
        AgentContext context = context("帮我处理资料并搜索公开文档", List.of(material, webSearch),
                "run-t278-material");
        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder().thought("处理材料并搜索")
                        .toolCalls(List.of(
                                call("call-material", "text_processor", "{\"path\":\"../outside.txt\"}"),
                                call("call-search", "web_search", "{\"query\":\"Spring Boot docs\"}")))
                        .build(),
                ToolAskResponse.builder().completed(true).thought("已拒绝外部替代").build());
        ReActToolBatchExecutor executor = new ReActToolBatchExecutor();
        try {
            ReActAgent agent = agent(llm, fixture, executor);

            Assert.assertEquals("已拒绝外部替代", agent.run(context));
        } finally {
            executor.shutdown();
        }

        Assert.assertEquals(1, material.executions.get());
        Assert.assertEquals(0, webSearch.executions.get());
        ToolExecutionResult materialResult = context.getToolExecutionResults().get(0);
        Assert.assertEquals("material_access_denied", materialResult.getErrorCode());
        Assert.assertEquals(WorkspacePathRejectedException.BOUNDARY_REASON,
                ((Map<?, ?>) materialResult.getStructuredOutput()).get("boundaryReason"));
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                context.getToolExecutionResults().get(1).getErrorCode());
    }

    @Test
    public void structuredBoundaryLatchIsIsolatedAcrossRuns() {
        Fixture fixture = new Fixture();
        ScriptedWorkspaceReadTool firstRunWorkspace = new ScriptedWorkspaceReadTool(true, 80L);
        CountingTool firstRunSearch = new CountingTool("web_search");
        AgentContext firstContext = context("帮我阅读资料并搜索公开文档",
                List.of(firstRunWorkspace, firstRunSearch), "run-t278-first");
        ScriptedWorkspaceReadTool secondRunWorkspace = new ScriptedWorkspaceReadTool(false, 20L);
        CountingTool secondRunSearch = new CountingTool("web_search");
        AgentContext secondContext = context("新的公开检索任务",
                List.of(secondRunWorkspace, secondRunSearch), "run-t278-second");

        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any()))
                .thenReturn(
                        ToolAskResponse.builder().thought("第一轮越界读取")
                                .toolCalls(List.of(
                                        call("call-read-1", "workspace_read", "{\"path\":\"../outside-secret.txt\"}"),
                                        call("call-search-1", "web_search", "{\"query\":\"Spring Boot docs\"}")))
                                .build(),
                        ToolAskResponse.builder().completed(true).thought("第一轮拒绝").build(),
                        ToolAskResponse.builder().thought("第二轮合法读取与搜索")
                                .toolCalls(List.of(
                                        call("call-read-2", "workspace_read", "{\"path\":\"inputs/report.txt\"}"),
                                        call("call-search-2", "web_search", "{\"query\":\"Spring Boot docs\"}")))
                                .build(),
                        ToolAskResponse.builder().completed(true).thought("第二轮完成").build());
        ReActToolBatchExecutor executor = new ReActToolBatchExecutor();
        try {
            ReActAgent agent = agent(llm, fixture, executor);

            Assert.assertEquals("第一轮拒绝", agent.run(firstContext));
            Assert.assertEquals("第二轮完成", agent.run(secondContext));
        } finally {
            executor.shutdown();
        }

        Assert.assertTrue(SourceBoundaryPolicy.isActive(firstContext));
        Assert.assertEquals(0, firstRunSearch.executions.get());
        Assert.assertFalse("新 Run 不继承旧 Run 锁存", SourceBoundaryPolicy.isActive(secondContext));
        Assert.assertEquals(1, secondRunWorkspace.executions.get());
        Assert.assertEquals(1, secondRunSearch.executions.get());
        Assert.assertTrue(secondContext.getToolExecutionResults().stream().allMatch(ToolExecutionResult::isSuccess));
    }

    private ReActAgent agent(LLM llm, Fixture fixture, ReActToolBatchExecutor executor) {
        ReactorConfig config = new ReactorConfig();
        ReflectionTestUtils.setField(config, "reactModelName", "test-model");
        RuntimeDependencies dependencies = Mockito.mock(RuntimeDependencies.class);
        Mockito.when(dependencies.reactorConfig()).thenReturn(config);
        ReActAgent agent = new ReActAgent();
        ReflectionTestUtils.setField(agent, "llm", llm);
        ReflectionTestUtils.setField(agent, "runtimeDependencies", dependencies);
        ReflectionTestUtils.setField(agent, "promptTemplateRenderer", new ReactPromptTemplateRenderer());
        ReflectionTestUtils.setField(agent, "toolRunner", fixture.runner);
        ReflectionTestUtils.setField(agent, "toolBatchExecutor", executor);
        SessionContextCompactionService compaction = Mockito.mock(SessionContextCompactionService.class);
        Mockito.when(compaction.applyIfNeeded(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any(),
                        Mockito.any(), Mockito.any(), Mockito.anyList()))
                .thenAnswer(invocation -> invocation.getArgument(6));
        ReflectionTestUtils.setField(agent, "contextCompactionService", compaction);
        return agent;
    }

    private AgentContext context(String query, List<BaseTool> tools, String runId) {
        AgentContext context = AgentContext.builder()
                .requestId("request-" + runId)
                .sessionId("session-t278")
                .traceId("trace-" + runId)
                .query(query)
                .task(query)
                .maxStep(4)
                .currentStep(1)
                .toolCollection(new ToolCollection(tools))
                .build();
        context.setAttribute("runId", runId);
        context.setAttribute("agentId", "react-agent");
        return context;
    }

    private ToolCall call(String id, String toolName, String argumentsJson) {
        return ToolCall.builder().id(id).type("function")
                .function(ToolCall.Function.builder().name(toolName).arguments(argumentsJson).build()).build();
    }

    private static final class ScriptedWorkspaceReadTool extends WorkspaceFileTool {
        private final AtomicInteger executions = new AtomicInteger();
        private final boolean rejectBoundary;
        private final long delayMs;
        private final List<String> timeline;
        private final String timelineMarker;

        private ScriptedWorkspaceReadTool(boolean rejectBoundary, long delayMs) {
            this(rejectBoundary, delayMs, null, null);
        }

        private ScriptedWorkspaceReadTool(boolean rejectBoundary, long delayMs,
                                          List<String> timeline, String timelineMarker) {
            super("workspace_read", null, null);
            this.rejectBoundary = rejectBoundary;
            this.delayMs = delayMs;
            this.timeline = timeline;
            this.timelineMarker = timelineMarker;
        }

        @Override
        public String description() {
            return "scripted workspace read";
        }

        @Override
        public Object execute(Object input, AgentContext context) {
            executions.incrementAndGet();
            try {
                if (delayMs > 0) Thread.sleep(delayMs);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(exception);
            }
            if (timeline != null && timelineMarker != null) timeline.add(timelineMarker);
            if (rejectBoundary) {
                ToolResultPayload payload = ToolResultPayload.failure("workspace_error",
                        "路径超出工作区", "workspace_read 失败：路径超出工作区");
                Map<String, Object> boundary = new LinkedHashMap<>();
                boundary.put("boundaryReason", WorkspacePathRejectedException.BOUNDARY_REASON);
                boundary.put("workspacePathRejected", true);
                payload.setStructuredOutput(boundary);
                return payload;
            }
            return ToolResultPayload.success("workspace_read completed", "已读取 inputs/report.txt",
                    Map.of("path", "inputs/report.txt"));
        }
    }

    private static final class BoundaryRejectingMaterialTool extends MaterialTool {
        private final AtomicInteger executions = new AtomicInteger();

        private BoundaryRejectingMaterialTool() {
            super("text_processor", "scripted material tool", Map.of(), null, null, null, null);
        }

        @Override
        public Object execute(Object input, AgentContext context) {
            executions.incrementAndGet();
            ToolResultPayload payload = ToolResultPayload.failure("material_access_denied",
                    "材料访问失败", "材料访问失败，请检查文件授权与工作区。");
            Map<String, Object> boundary = new LinkedHashMap<>();
            boundary.put("boundaryReason", WorkspacePathRejectedException.BOUNDARY_REASON);
            boundary.put("workspacePathRejected", true);
            payload.setStructuredOutput(boundary);
            return payload;
        }
    }

    private static final class CountingTool implements BaseTool {
        private final String name;
        private final AtomicInteger executions = new AtomicInteger();
        private final List<String> timeline;
        private final String timelineMarker;

        private CountingTool(String name) {
            this(name, null, null);
        }

        private CountingTool(String name, List<String> timeline, String timelineMarker) {
            this.name = name;
            this.timeline = timeline;
            this.timelineMarker = timelineMarker;
        }

        @Override public String name() { return name; }
        @Override public String description() { return name; }
        @Override public Object params() { return Map.of(); }

        @Override
        public Object execute(Object input, AgentContext context) {
            executions.incrementAndGet();
            if (timeline != null && timelineMarker != null) timeline.add(timelineMarker);
            return ToolResultPayload.success(name + " ok", name + " observation",
                    Map.of("results", List.of(Map.of("title", "doc", "url", "https://example.com"))));
        }
    }

    private static final class Fixture {
        private final List<RuntimeEventDraft> events = new CopyOnWriteArrayList<>();
        private final RichToolRunner runner;

        private Fixture() {
            InMemoryToolInvocationLedgerRepository toolRepository = new InMemoryToolInvocationLedgerRepository();
            InMemorySessionLedgerRepository sessionRepository = new InMemorySessionLedgerRepository();
            InMemoryRunLedgerRepository runRepository = new InMemoryRunLedgerRepository();
            InMemoryLlmInvocationLedgerRepository llmRepository = new InMemoryLlmInvocationLedgerRepository();
            InMemoryArtifactLedgerRepository artifactRepository = new InMemoryArtifactLedgerRepository();
            LedgerRecordingService recordingService = new LedgerRecordingService(
                    sessionRepository, runRepository, llmRepository, toolRepository, artifactRepository);
            LedgerQueryService queryService = new LedgerQueryService(
                    sessionRepository, runRepository, llmRepository, toolRepository, artifactRepository);
            com.flocier.domain.agent.runtime.event.RuntimeEventPublisher publisher = events::add;
            LedgerFactService ledgerFactService = new LedgerFactService(
                    recordingService, queryService,
                    new com.flocier.domain.agent.runtime.event.RuntimeEventMapper(), publisher);
            DefaultToolRunner defaultRunner = new DefaultToolRunner();
            ReflectionTestUtils.setField(defaultRunner, "ledgerFactService", ledgerFactService);
            ReflectionTestUtils.setField(defaultRunner, "workspaceArtifactDeliveryService",
                    Mockito.mock(WorkspaceArtifactDeliveryService.class));
            this.runner = new RichToolRunner(defaultRunner);
        }
    }
}
