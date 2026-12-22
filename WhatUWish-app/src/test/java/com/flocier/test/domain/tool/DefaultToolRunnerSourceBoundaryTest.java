package com.flocier.test.domain.tool;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.SourceBoundaryPolicy;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.DefaultToolRunner;
import com.flocier.domain.agent.runtime.agent.tool.PreparedToolExecution;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.rich.RichTool;
import com.flocier.domain.agent.runtime.agent.tool.rich.RichToolRunner;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.ToolEventSummary;
import com.flocier.domain.agent.runtime.workspace.WorkspacePathRejectedException;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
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
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

/** KI-SEC-002：统一工具执行入口硬阻断、审计、结构化边界锁存与 Rich Tool 路径。 */
public class DefaultToolRunnerSourceBoundaryTest {

    private static final String LOCAL_QUERY = "读取 D:\\JavaStudy\\ai-agent-station-study\\pom.xml";

    @Test
    public void blocksExternalToolBeforeExecutionAndRecordsControlledAudit() {
        Fixture fixture = new Fixture();
        CountingTool webSearch = new CountingTool("web_search");
        AgentContext context = fixture.context(LOCAL_QUERY);

        ToolExecutionResult result = fixture.runner.run(new ToolCollection(List.of(webSearch)),
                request("web_search", "call-search"), context);

        Assert.assertFalse(result.isSuccess());
        Assert.assertEquals("failed", result.getStatus());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE, result.getErrorCode());
        Assert.assertEquals("策略阻断不应调用工具本体", 0, webSearch.executions.get());
        Assert.assertTrue(result.getLlmObservation().startsWith("tool_ok=false"));
        Assert.assertTrue(result.getLlmObservation().contains("来源边界策略已阻止"));
        Assert.assertTrue(result.getLlmObservation().contains("上传"));
        Map<?, ?> structured = (Map<?, ?>) result.getStructuredOutput();
        Assert.assertEquals(Boolean.TRUE, structured.get("policyBlocked"));
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                structured.get("errorCode"));

        List<ToolInvocationLedgerEntity> invocations = fixture.toolRepository.findByRunId("run-source-boundary");
        Assert.assertEquals(1, invocations.size());
        Assert.assertEquals("failed", invocations.get(0).getStatus());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                invocations.get(0).getErrorCode());
        Assert.assertEquals(List.of(RuntimeEventType.TOOL_STARTED, RuntimeEventType.TOOL_RESULT),
                fixture.events.stream().map(RuntimeEventDraft::getEventType).toList());
        com.flocier.domain.agent.runtime.event.ToolResultPayload payload =
                (com.flocier.domain.agent.runtime.event.ToolResultPayload) fixture.events.get(1).getPayload();
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE, payload.getErrorCode());
        Assert.assertEquals("已阻止：来源边界策略", ToolEventSummary.result(
                "web_search", "failed", false, result.getStructuredOutput(), List.of(),
                result.getErrorCode(), result.getErrorMessage()));
    }

    @Test
    public void blocksAllD092ExternalToolsButKeepsWorkspaceRagAndSessionToolsUsable() {
        Fixture fixture = new Fixture();
        AgentContext context = fixture.context(LOCAL_QUERY);
        List<CountingTool> external = SourceBoundaryPolicy.BLOCKED_EXTERNAL_TOOL_LIST.stream()
                .map(CountingTool::new).toList();
        List<BaseTool> tools = new ArrayList<>(external);
        CountingTool rag = new CountingTool("rag_retrieval_tool");
        CountingTool session = new CountingTool("session_search");
        CountingTool workspace = new CountingTool("workspace_read");
        tools.addAll(List.of(rag, session, workspace));
        ToolCollection collection = new ToolCollection(tools);

        for (CountingTool tool : external) {
            ToolExecutionResult result = fixture.runner.run(collection,
                    request(tool.name(), "call-" + tool.name()), context);
            Assert.assertEquals(tool.name(), SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                    result.getErrorCode());
            Assert.assertEquals("被阻断工具不得执行: " + tool.name(), 0, tool.executions.get());
        }
        Assert.assertEquals("未阻断工具应正常执行", 1,
                fixture.runner.run(collection, request("rag_retrieval_tool", "call-rag"), context).isSuccess() ? 1 : 0);
        Assert.assertTrue(fixture.runner.run(collection, request("session_search", "call-session"), context).isSuccess());
        Assert.assertTrue(fixture.runner.run(collection, request("workspace_read", "call-workspace"), context).isSuccess());
        Assert.assertEquals(1, rag.executions.get());
        Assert.assertEquals(1, session.executions.get());
        Assert.assertEquals(1, workspace.executions.get());
    }

    @Test
    public void prepareAndPrepareResolvedBlockBeforeExecution() {
        Fixture fixture = new Fixture();
        CountingTool webSearch = new CountingTool("web_search");
        CountingTool richBlocked = new CountingTool("code_interpreter");
        AgentContext context = fixture.context(LOCAL_QUERY);
        ToolCollection collection = new ToolCollection(List.of(webSearch, richBlocked));

        PreparedToolExecution prepared = fixture.runner.prepare(collection,
                request("web_search", "call-prepare"), context);
        Assert.assertFalse(prepared.isReady());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                prepared.getPreparationFailure().getErrorCode());
        Assert.assertEquals(0, webSearch.executions.get());

        PreparedToolExecution resolved = fixture.runner.prepareResolved(richBlocked,
                request("code_interpreter", "call-resolved"), context, "rich_code_interpreter", Instant.now());
        Assert.assertFalse(resolved.isReady());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                resolved.getPreparationFailure().getErrorCode());
        Assert.assertEquals(0, richBlocked.executions.get());
        Assert.assertEquals(2, fixture.toolRepository.findByRunId("run-source-boundary").size());
    }

    @Test
    public void structuredWorkspaceBoundaryRejectionLatchesPolicyForLaterSteps() {
        Fixture fixture = new Fixture();
        AgentContext context = fixture.context("分析工作区里的资料");
        BaseTool boundaryRejecting = new BaseTool() {
            @Override public String name() { return "workspace_read"; }
            @Override public String description() { return "reject host path"; }
            @Override public Object params() { return Map.of(); }
            @Override public Object execute(Object input, AgentContext ignored) {
                ToolResultPayload payload = ToolResultPayload.failure(
                        "workspace_error", "只接受工作区相对路径", "workspace_read 失败：只接受工作区相对路径");
                payload.setStructuredOutput(Map.of(
                        "boundaryReason", WorkspacePathRejectedException.BOUNDARY_REASON,
                        "workspacePathRejected", true));
                return payload;
            }
        };
        CountingTool webSearch = new CountingTool("web_search");
        ToolCollection collection = new ToolCollection(List.of(boundaryRejecting, webSearch));

        ToolExecutionResult first = fixture.runner.run(collection,
                request("workspace_read", "call-read"), context);
        Assert.assertFalse(first.isSuccess());
        Assert.assertTrue("结构化边界拒绝应锁存来源边界策略", SourceBoundaryPolicy.isActive(context));

        ToolExecutionResult second = fixture.runner.run(collection,
                request("web_search", "call-search"), context);
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE, second.getErrorCode());
        Assert.assertEquals("锁存后外部工具不得执行", 0, webSearch.executions.get());
    }

    @Test
    public void executeTimeLatchBlocksAlreadyPreparedExternalTool() {
        Fixture fixture = new Fixture();
        CountingTool webSearch = new CountingTool("web_search");
        AgentContext context = fixture.context("分析工作区里的资料");
        ToolCollection collection = new ToolCollection(List.of(webSearch));
        PreparedToolExecution prepared = fixture.runner.prepare(collection,
                request("web_search", "call-race"), context);
        Assert.assertTrue(prepared.isReady());

        SourceBoundaryPolicy.recordWorkspaceBoundaryRejection(context,
                Map.of("boundaryReason", WorkspacePathRejectedException.BOUNDARY_REASON));
        ToolExecutionResult result = fixture.runner.execute(prepared, context);

        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE, result.getErrorCode());
        Assert.assertEquals("执行前再次检查必须阻止已预备调用", 0, webSearch.executions.get());
        List<ToolInvocationLedgerEntity> invocations = fixture.toolRepository.findByRunId("run-source-boundary");
        Assert.assertEquals(1, invocations.size());
        Assert.assertEquals("failed", invocations.get(0).getStatus());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                invocations.get(0).getErrorCode());
        Assert.assertEquals(1, fixture.events.stream()
                .filter(event -> event.getEventType() == RuntimeEventType.TOOL_RESULT).count());
    }

    @Test
    public void richToolPathIsBlockedAndStructuredRichBoundaryLatches() {
        Fixture fixture = new Fixture();
        RichToolRunner richRunner = new RichToolRunner(fixture.runner);
        CountingRichTool codeInterpreter = new CountingRichTool("code_interpreter");

        AgentContext blockedContext = fixture.context(LOCAL_QUERY);
        PreparedToolExecution blockedPrepare = richRunner.prepare(
                new ToolCollection(List.of(codeInterpreter)),
                request("code_interpreter", "call-rich-blocked"), blockedContext);
        Assert.assertFalse(blockedPrepare.isReady());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                blockedPrepare.getPreparationFailure().getErrorCode());
        Assert.assertEquals(0, codeInterpreter.executions.get());

        AgentContext raceContext = fixture.context("分析工作区里的资料");
        PreparedToolExecution ready = richRunner.prepare(
                new ToolCollection(List.of(codeInterpreter)),
                request("code_interpreter", "call-rich-race"), raceContext);
        Assert.assertTrue(ready.isReady());
        SourceBoundaryPolicy.recordWorkspaceBoundaryRejection(raceContext,
                Map.of("workspacePathRejected", true));
        ToolExecutionResult raceResult = richRunner.execute(ready, raceContext);
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE, raceResult.getErrorCode());
        Assert.assertEquals("Rich Tool 路径必须同样硬阻断", 0, codeInterpreter.executions.get());

        CountingRichTool boundaryRich = new CountingRichTool("custom_rich") {
            @Override
            public ToolExecutionResult executeRich(ToolInvokeRequest request, AgentContext context,
                                                   ToolInvocationLedgerEntity invocation, Instant startedAt) {
                executions.incrementAndGet();
                Map<String, Object> structured = new LinkedHashMap<>();
                structured.put("boundaryReason", WorkspacePathRejectedException.BOUNDARY_REASON);
                return ToolExecutionResult.builder()
                        .toolName(name()).toolCallId(request.getToolCallId()).sourceType(richToolType())
                        .success(false).status("failed").errorCode("material_access_denied")
                        .structuredOutput(structured).llmObservation("material access denied")
                        .startedAt(startedAt).finishedAt(Instant.now()).durationMs(1L).build();
            }
        };
        AgentContext richBoundaryContext = fixture.context("分析工作区里的资料");
        PreparedToolExecution richPrepared = richRunner.prepare(
                new ToolCollection(List.of(boundaryRich)),
                request("custom_rich", "call-rich-boundary"), richBoundaryContext);
        Assert.assertTrue(richPrepared.isReady());
        richRunner.execute(richPrepared, richBoundaryContext);
        Assert.assertTrue("Rich Tool 的结构化边界拒绝也应锁存策略",
                SourceBoundaryPolicy.isActive(richBoundaryContext));
    }

    @Test
    public void newRunContextDoesNotInheritLatch() {
        Fixture fixture = new Fixture();
        CountingTool webSearch = new CountingTool("web_search");
        ToolCollection collection = new ToolCollection(List.of(webSearch));

        AgentContext localRun = fixture.context(LOCAL_QUERY);
        ToolExecutionResult blocked = fixture.runner.run(collection,
                request("web_search", "call-run-1"), localRun);
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE, blocked.getErrorCode());

        AgentContext publicRun = fixture.context("请搜索 Spring Boot 官方文档");
        ToolExecutionResult allowed = fixture.runner.run(collection,
                request("web_search", "call-run-2"), publicRun);
        Assert.assertTrue(allowed.isSuccess());
        Assert.assertEquals(1, webSearch.executions.get());
    }

    @Test
    public void blocksConditionalExternalFetchInvocationsWhileKeepingLocalTemplateAndDocGeneration() {
        Fixture fixture = new Fixture();
        CountingTool templateFiller = new CountingTool("template_filler");
        CountingTool documentGenerate = new CountingTool("document_generate");
        CountingTool slidesGenerate = new CountingTool("slides_generate");
        ToolCollection collection = new ToolCollection(List.of(templateFiller, documentGenerate, slidesGenerate));
        AgentContext context = fixture.context(LOCAL_QUERY);

        ToolExecutionResult blockedTemplate = fixture.runner.run(collection,
                requestWithArguments("template_filler", "call-template-url",
                        Map.of("template_source", "url",
                                "template_url", "https://github.com/haixin-ye/ai-agent-station-study",
                                "output_path", "outputs/pom.md")),
                context);
        Assert.assertFalse(blockedTemplate.isSuccess());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                blockedTemplate.getErrorCode());
        Assert.assertEquals("template_filler URL 抓取不得调用工具本体", 0, templateFiller.executions.get());
        Map<?, ?> structured = (Map<?, ?>) blockedTemplate.getStructuredOutput();
        Assert.assertEquals(Boolean.TRUE, structured.get("policyBlocked"));
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                structured.get("errorCode"));

        ToolExecutionResult blockedDocument = fixture.runner.run(collection,
                requestWithArguments("document_generate", "call-doc-url",
                        Map.of("output_path", "outputs/report.html",
                                "content", "# 报告\n\n![图](https://github.com/foo/bar.png)")),
                context);
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                blockedDocument.getErrorCode());
        Assert.assertEquals(0, documentGenerate.executions.get());

        ToolExecutionResult blockedSlides = fixture.runner.run(collection,
                requestWithArguments("slides_generate", "call-slides-url",
                        Map.of("output_path", "outputs/deck.pptx",
                                "slides", List.of(Map.of("layout", "image",
                                        "image", Map.of("url", "https://cdn.example.com/a.jpg"))))),
                context);
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                blockedSlides.getErrorCode());
        Assert.assertEquals(0, slidesGenerate.executions.get());

        ToolExecutionResult localTemplate = fixture.runner.run(collection,
                requestWithArguments("template_filler", "call-template-string",
                        Map.of("template_source", "string", "template_string", "Hello {{ name }}")),
                context);
        Assert.assertTrue("策略激活时正常 string 模板仍应可用", localTemplate.isSuccess());
        Assert.assertEquals(1, templateFiller.executions.get());

        ToolExecutionResult localDocument = fixture.runner.run(collection,
                requestWithArguments("document_generate", "call-doc-local",
                        Map.of("output_path", "outputs/report.html",
                                "content", "# 正常报告\n\n参见 [文档](https://spring.io/docs)")),
                context);
        Assert.assertTrue("不含远程图片的文档生成不得被误杀", localDocument.isSuccess());
        Assert.assertEquals(1, documentGenerate.executions.get());
    }

    private static ToolInvokeRequest request(String toolName, String toolCallId) {
        return requestWithArguments(toolName, toolCallId, Map.of("query", "local file"));
    }

    private static ToolInvokeRequest requestWithArguments(String toolName, String toolCallId,
                                                          Map<String, Object> arguments) {
        return ToolInvokeRequest.builder()
                .toolName(toolName)
                .toolCallId(toolCallId)
                .requestId("request-source-boundary")
                .sessionId("session-source-boundary")
                .step(1)
                .arguments(arguments)
                .build();
    }

    private static final class CountingTool implements BaseTool {
        private final String name;
        final AtomicInteger executions = new AtomicInteger();

        private CountingTool(String name) {
            this.name = name;
        }

        @Override public String name() { return name; }
        @Override public String description() { return name; }
        @Override public Object params() { return Map.of(); }
        @Override public Object execute(Object input, AgentContext context) {
            executions.incrementAndGet();
            return ToolResultPayload.success(name + " ok", name + " observation", Map.of("ok", true));
        }
    }

    private static class CountingRichTool implements RichTool {
        private final String name;
        final AtomicInteger executions = new AtomicInteger();

        private CountingRichTool(String name) {
            this.name = name;
        }

        @Override public String name() { return name; }
        @Override public String description() { return name; }
        @Override public Object params() { return Map.of(); }
        @Override public String richToolType() { return "rich_test"; }
        @Override public Object execute(Object input, AgentContext context) { return null; }
        @Override public ToolExecutionResult executeRich(ToolInvokeRequest request, AgentContext context,
                                                         ToolInvocationLedgerEntity invocation, Instant startedAt) {
            executions.incrementAndGet();
            return ToolExecutionResult.builder()
                    .toolName(name).toolCallId(request.getToolCallId()).sourceType(richToolType())
                    .success(true).status("success").llmObservation("rich ok")
                    .startedAt(startedAt).finishedAt(Instant.now()).durationMs(1L).build();
        }
    }

    private static final class Fixture {
        private final InMemoryToolInvocationLedgerRepository toolRepository;
        private final List<RuntimeEventDraft> events = new ArrayList<>();
        private final DefaultToolRunner runner = new DefaultToolRunner();

        private Fixture() {
            toolRepository = new InMemoryToolInvocationLedgerRepository();
            InMemorySessionLedgerRepository sessionRepository = new InMemorySessionLedgerRepository();
            InMemoryRunLedgerRepository runRepository = new InMemoryRunLedgerRepository();
            InMemoryLlmInvocationLedgerRepository llmRepository = new InMemoryLlmInvocationLedgerRepository();
            InMemoryArtifactLedgerRepository artifactRepository = new InMemoryArtifactLedgerRepository();
            LedgerRecordingService recordingService = new LedgerRecordingService(
                    sessionRepository, runRepository, llmRepository, toolRepository, artifactRepository);
            LedgerQueryService queryService = new LedgerQueryService(
                    sessionRepository, runRepository, llmRepository, toolRepository, artifactRepository);
            RuntimeEventPublisher publisher = events::add;
            LedgerFactService ledgerFactService = new LedgerFactService(
                    recordingService, queryService, new RuntimeEventMapper(), publisher);
            ReflectionTestUtils.setField(runner, "ledgerFactService", ledgerFactService);
        }

        private AgentContext context(String query) {
            AgentContext context = AgentContext.builder()
                    .requestId("request-source-boundary")
                    .sessionId("session-source-boundary")
                    .traceId("trace-source-boundary")
                    .query(query)
                    .task(query)
                    .currentStep(1)
                    .build();
            context.setAttribute("runId", "run-source-boundary");
            context.setAttribute("agentId", "react-agent");
            return context;
        }
    }
}
