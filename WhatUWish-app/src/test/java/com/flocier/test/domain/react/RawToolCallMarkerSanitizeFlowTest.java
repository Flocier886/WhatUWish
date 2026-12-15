package com.flocier.test.domain.react;

import cn.bugstack.wrench.design.framework.tree.StrategyHandler;
import com.flocier.domain.agent.artifact.content.ArtifactContentLocator;
import com.flocier.domain.agent.artifact.content.ArtifactContentStore;
import com.flocier.domain.agent.artifact.content.ArtifactStoredContent;
import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.execute.model.ReactExecuteResultEntity;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import com.flocier.domain.agent.execute.react.step.factory.DefaultReactWorkflowStrategyFactory;
import com.flocier.domain.agent.ledger.model.entity.RunLedgerEntity;
import com.flocier.domain.agent.ledger.model.execution.ExecutionRunView;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.ledger.service.replay.DefaultToolReplayProjector;
import com.flocier.domain.agent.ledger.service.replay.ReplayProjector;
import com.flocier.domain.agent.ledger.service.replay.ToolReplayProjectorRegistry;
import com.flocier.domain.agent.ledger.service.replay.artifact.ArtifactReplayResolver;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.RawToolCallMarkerSanitizer;
import com.flocier.domain.agent.runtime.event.RunCompletedPayload;
import com.flocier.domain.agent.runtime.event.RunFailedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEvent;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.RuntimeReplayEventMapper;
import com.flocier.domain.agent.runtime.memory.MemoryFacade;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

/** KI-AGENT-001：原始工具调用协议块不得进入终答/summary；live 与 replay 读取同一清洗结果。 */
public class RawToolCallMarkerSanitizeFlowTest {

    private static final String DSML_BLOCK = "<｜｜DSML｜｜ calls>\n"
            + "<｜｜DSML｜｜ invoke name=\"workspace_list\">\n"
            + "<｜｜DSML｜｜ parameter name=\"path\">inputs</｜｜DSML｜｜ parameter>\n"
            + "</｜｜DSML｜｜ invoke>\n"
            + "</｜｜DSML｜｜ calls>";

    @Test
    public void sanitizerKeepsNormalTextAndRemovesNestedDsmlBlock() {
        String raw = "已读取工作区文件，结论如下。\n" + DSML_BLOCK + "\n请查看产物。";

        String sanitized = RawToolCallMarkerSanitizer.sanitize(raw);

        Assert.assertTrue(sanitized.contains("已读取工作区文件，结论如下。"));
        Assert.assertTrue(sanitized.contains("请查看产物。"));
        Assert.assertFalse(sanitized.contains("DSML"));
        Assert.assertFalse(sanitized.contains("workspace_list"));
    }

    @Test
    public void sanitizerReturnsEmptyWhenOnlyRawMarkersRemain() {
        Assert.assertEquals("", RawToolCallMarkerSanitizer.sanitize(DSML_BLOCK));
        Assert.assertEquals("", RawToolCallMarkerSanitizer.sanitize(
                "<｜｜DSML｜｜ calls> <｜｜DSML｜｜ invoke name=\"file_read\">"));
        Assert.assertEquals("", RawToolCallMarkerSanitizer.sanitize("<|tool_call|>"));
    }

    @Test
    public void sanitizerRemovesKnownToolCallTagBlocksAndTokens() {
        String raw = "正常说明。\n<tool_call>{\"name\":\"file_read\"}</tool_call>\n"
                + "<|tool_call|>\n后续说明。";

        String sanitized = RawToolCallMarkerSanitizer.sanitize(raw);

        Assert.assertTrue(sanitized.contains("正常说明。"));
        Assert.assertTrue(sanitized.contains("后续说明。"));
        Assert.assertFalse(sanitized.contains("<tool_call>"));
        Assert.assertFalse(sanitized.contains("<|tool_call|>"));
        Assert.assertFalse(sanitized.contains("file_read"));
    }

    @Test
    public void sanitizerPreservesHtmlCodeAnglesMarkdownAndChinese() {
        String normal = "说明：<div class=\"box\">内容</div>\n"
                + "```java\nMap<String, List<Integer>> map = new HashMap<>();\n```\n"
                + "Markdown **正文** 与 <tool_call_placeholder> 保持不变。";

        Assert.assertFalse(RawToolCallMarkerSanitizer.containsMarker(normal));
        Assert.assertEquals(normal, RawToolCallMarkerSanitizer.sanitize(normal));
    }

    @Test
    public void normalCompletionLiveAndReplayShareSanitizedSummary() throws Exception {
        StrategyFixture fixture = new StrategyFixture("正常结论。\n" + DSML_BLOCK, false);

        fixture.execute();

        assertEquals("正常结论。", fixture.context.getResult());
        assertTrue(fixture.printerEvents.contains("result:正常结论。"));
        assertEquals("正常结论。", ((ReactExecuteResultEntity) fixture.writerMessages.get(0)).getContent());

        RunCompletedPayload live = fixture.liveCompletedPayload();
        assertEquals("正常结论。", live.getSummary());
        assertFalse(live.getSummary().contains("DSML"));

        RunCompletedPayload replay = fixture.replayCompletedPayload();
        assertEquals(live.getSummary(), replay.getSummary());
        Assert.assertEquals(fixture.context.getResult(), replay.getSummary());
    }

    @Test
    public void maxStepsMixedMarkersKeepNormalTextInSummary() throws Exception {
        StrategyFixture fixture = new StrategyFixture("已完成第一阶段。\n" + DSML_BLOCK, true);

        fixture.execute();

        assertEquals("已完成第一阶段。", fixture.context.getResult());
        assertTrue(fixture.printerEvents.contains("result:已完成第一阶段。"));
        Assert.assertEquals("已完成第一阶段。", fixture.persistedRun().getSummary());
        assertFalse(fixture.persistedRun().getSummary().contains("DSML"));
        RunFailedPayload replay = fixture.replayFailedPayload();
        assertFalse(replay.getErrorMessage().contains("DSML"));
        assertEquals(fixture.liveFailedPayload().getErrorMessage(), replay.getErrorMessage());
    }

    @Test
    public void maxStepsOnlyMarkersFallbackToControlledSummaryWithoutRawMarker() throws Exception {
        StrategyFixture fixture = new StrategyFixture(
                "<｜｜DSML｜｜ calls> <｜｜DSML｜｜ invoke name=\"file_read\">", true);

        fixture.execute();

        String summary = fixture.context.getResult();
        assertTrue(summary.contains("步数上限"));
        assertTrue(summary.contains("任务") || summary.contains("工具调用"));
        assertFalse(summary.contains("DSML"));
        assertTrue(fixture.printerEvents.contains("result:" + summary));
        assertEquals(summary, fixture.persistedRun().getSummary());
        assertEquals(summary, ((ReactExecuteResultEntity) fixture.writerMessages.get(0)).getContent());

        RunFailedPayload live = fixture.liveFailedPayload();
        assertFalse(live.getErrorMessage().contains("DSML"));
        assertTrue(live.getErrorMessage().contains("步数上限"));
        RunFailedPayload replay = fixture.replayFailedPayload();
        assertEquals(live.getErrorMessage(), replay.getErrorMessage());
    }

    private static final class StrategyFixture {
        private final String runId = "run-219";
        private final String sessionId = "session-219";
        private final InMemorySessionLedgerRepository sessionRepository = new InMemorySessionLedgerRepository();
        private final InMemoryRunLedgerRepository runRepository = new InMemoryRunLedgerRepository();
        private final InMemoryLlmInvocationLedgerRepository llmRepository = new InMemoryLlmInvocationLedgerRepository();
        private final InMemoryToolInvocationLedgerRepository toolRepository = new InMemoryToolInvocationLedgerRepository();
        private final InMemoryArtifactLedgerRepository artifactRepository = new InMemoryArtifactLedgerRepository();
        private final LedgerRecordingService recordingService = new LedgerRecordingService(
                sessionRepository, runRepository, llmRepository, toolRepository, artifactRepository);
        private final LedgerQueryService queryService = new LedgerQueryService(
                sessionRepository, runRepository, llmRepository, toolRepository, artifactRepository);
        private final List<RuntimeEventDraft> published = new ArrayList<>();
        private final LedgerFactService ledger = new LedgerFactService(
                recordingService, queryService, new RuntimeEventMapper(), published::add);
        private final List<String> printerEvents = new ArrayList<>();
        private final List<Object> writerMessages = new ArrayList<>();
        private final AgentContext context;
        private final ReactAgentWorkflowExecuteStrategy strategy = new ReactAgentWorkflowExecuteStrategy();

        @SuppressWarnings("unchecked")
        private StrategyFixture(String rawAgentResult, boolean maxStepReached) throws Exception {
            AgentContext ctx = AgentContext.builder()
                    .requestId("request-219")
                    .sessionId(sessionId)
                    .traceId("trace-219")
                    .query("整理文件")
                    .task("整理文件")
                    .maxStep(3)
                    .printer((type, content) -> printerEvents.add(type + ":" + content))
                    .resultWriter(payload -> writerMessages.add(payload))
                    .build();
            ctx.setAttribute("runId", runId);
            ctx.setAttribute("agentId", "agent-219");
            context = ctx;

            StrategyHandler<ExecuteCommandEntity, DefaultReactWorkflowStrategyFactory.DynamicContext, String> handler =
                    Mockito.mock(StrategyHandler.class);
            when(handler.apply(any(), any())).thenAnswer(invocation -> {
                if (maxStepReached) {
                    ctx.setFinishReason("max_step_reached");
                }
                return rawAgentResult;
            });
            DefaultReactWorkflowStrategyFactory factory = Mockito.mock(DefaultReactWorkflowStrategyFactory.class);
            when(factory.workflowStrategyHandler()).thenReturn(handler);
            RunWorkspaceService workspace = Mockito.mock(RunWorkspaceService.class);
            when(workspace.prepare(any(), any())).thenReturn(List.of());
            when(workspace.hasFiles(any())).thenReturn(false);
            MemoryFacade memoryFacade = Mockito.mock(MemoryFacade.class);
            when(memoryFacade.buildMemoryPrompt(anyString(), any(), anyString())).thenReturn(null);

            ReflectionTestUtils.setField(strategy, "defaultReactWorkflowStrategyFactory", factory);
            ReflectionTestUtils.setField(strategy, "ledgerFactService", ledger);
            ReflectionTestUtils.setField(strategy, "memoryFacade", memoryFacade);
            ReflectionTestUtils.setField(strategy, "runWorkspaceService", workspace);
            ReflectionTestUtils.setField(strategy, "skillReviewService", null);
            ReflectionTestUtils.setField(strategy, "workingMemoryEnabled", false);
        }

        private void execute() throws Exception {
            ExecuteCommandEntity command = ExecuteCommandEntity.builder()
                    .aiAgentId("agent-219")
                    .sessionId(sessionId)
                    .message("整理文件")
                    .maxStep(3)
                    .build();
            strategy.execute(command, context);
        }

        private RunLedgerEntity persistedRun() {
            return runRepository.findByRunId(runId).orElseThrow();
        }

        private RunCompletedPayload liveCompletedPayload() {
            return (RunCompletedPayload) lastPayload(RuntimeEventType.RUN_COMPLETED);
        }

        private RunFailedPayload liveFailedPayload() {
            return (RunFailedPayload) lastPayload(RuntimeEventType.RUN_FAILED);
        }

        private Object lastPayload(RuntimeEventType type) {
            for (int index = published.size() - 1; index >= 0; index--) {
                if (published.get(index).getEventType() == type) {
                    return published.get(index).getPayload();
                }
            }
            throw new AssertionError("missing published event: " + type);
        }

        private List<RuntimeEvent> replayEvents() {
            RunLedgerEntity run = persistedRun();
            ArtifactContentStore store = new ArtifactContentStore() {
                @Override
                public ArtifactStoredContent inspect(ArtifactContentLocator locator) {
                    return new ArtifactStoredContent(0L);
                }

                @Override
                public InputStream openDownload(ArtifactContentLocator locator) {
                    return InputStream.nullInputStream();
                }

                @Override
                public byte[] readPreview(ArtifactContentLocator locator, int maxBytes) {
                    return new byte[0];
                }
            };
            ReplayProjector projector = new ReplayProjector(
                    new ToolReplayProjectorRegistry(List.of(), new DefaultToolReplayProjector()),
                    new ArtifactReplayResolver(), store);
            ExecutionRunView view = ExecutionRunView.builder()
                    .run(run)
                    .llmCycles(List.of())
                    .orphanToolInvocations(List.of())
                    .unassociatedArtifacts(List.of())
                    .build();
            return new RuntimeReplayEventMapper().project(run, projector.project(view)).getEvents();
        }

        private RunCompletedPayload replayCompletedPayload() {
            return replayEvents().stream()
                    .filter(event -> event.getEventType() == RuntimeEventType.RUN_COMPLETED)
                    .map(RuntimeEvent::getPayload)
                    .map(RunCompletedPayload.class::cast)
                    .findFirst().orElseThrow();
        }

        private RunFailedPayload replayFailedPayload() {
            return replayEvents().stream()
                    .filter(event -> event.getEventType() == RuntimeEventType.RUN_FAILED)
                    .map(RuntimeEvent::getPayload)
                    .map(RunFailedPayload.class::cast)
                    .findFirst().orElseThrow();
        }
    }
}
