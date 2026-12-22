package com.flocier.test.domain.file;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.artifact.content.ArtifactContentRemover;
import com.flocier.domain.agent.artifact.content.ArtifactContentWriteRequest;
import com.flocier.domain.agent.artifact.content.ArtifactContentWriter;
import com.flocier.domain.agent.artifact.content.ArtifactStoredContent;
import com.flocier.domain.agent.runtime.event.ArtifactCreatedPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.artifact.selection.ArtifactSelectionResult;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import com.flocier.domain.agent.runtime.workspace.WorkspaceArtifactRegistrationService;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IToolInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.infrastructure.artifact.adapter.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.service.RoutingArtifactContentStore;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryConversationFileRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactIdentity;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

public class WorkspaceArtifactRegistrationServiceTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    @Test
    public void registersHostCliOutputAgainstTrustedInvocation() throws Exception {
        var backend = new LocalArtifactContentStoreBackend(temporary.newFolder("host-cli-store").getPath());
        var workspace = new RunWorkspaceService(new RoutingArtifactContentStore(List.of(backend)),
                new InMemoryConversationFileRepository(), temporary.newFolder("host-cli-runs").getPath());
        var context = AgentContext.builder().sessionId("session").requestId("request").traceId("trace").build();
        context.setAttribute("runId", "run");
        workspace.prepare(context, List.of());
        try {
            var output = workspace.writable(context, "outputs/search.txt");
            Files.writeString(output, "原始搜索结果");
            ArtifactContentWriter writer = request -> new ArtifactStoredContent(request.getContent().length);
            IArtifactLedgerRepository artifacts = mock(IArtifactLedgerRepository.class);
            when(artifacts.findByIdempotencyKey(anyString())).thenReturn(Optional.empty());
            IToolInvocationLedgerRepository invocations = mock(IToolInvocationLedgerRepository.class);
            when(invocations.findByRunId("run")).thenReturn(List.of(ToolInvocationLedgerEntity.builder()
                    .toolInvocationId("cli-invocation").toolCallId("cli-call").toolName("host_cli").build()));
            LedgerRecordingService ledger = mock(LedgerRecordingService.class);
            AtomicReference<ArtifactLedgerEntity> saved = new AtomicReference<>();
            when(ledger.recordArtifact(any(), anyBoolean())).thenAnswer(call -> {
                ArtifactLedgerEntity entity = call.getArgument(0);
                saved.set(entity);
                return entity;
            });
            var registration = new WorkspaceArtifactRegistrationService(workspace, writer,
                    mock(ArtifactContentRemover.class), artifacts, invocations, ledger,
                    new RuntimeEventMapper(), RuntimeEventPublisher.noop(), "local_artifact_storage", "");

            assertThrows(IllegalArgumentException.class,
                    () -> registration.registerHostCliOutput(context, output, "other-call"));
            var result = registration.registerHostCliOutput(context, output, "cli-call");
            assertEquals("outputs/search.txt", result.get("path"));
            assertEquals(saved.get().getArtifactId(), result.get("artifactId"));
            assertEquals("cli-invocation", saved.get().getToolInvocationId());
            assertEquals("host_cli", saved.get().getSourceName());
            assertEquals("visible", saved.get().getVisibility());
            var inputFile = workspace.root(context).resolve("inputs/forbidden.txt");
            Files.writeString(inputFile, "not output");
            assertThrows(IllegalArgumentException.class,
                    () -> registration.registerHostCliOutput(context, inputFile, "cli-call"));
        } finally {
            workspace.finish(context);
        }
    }

    @Test
    public void registersXlsxAsTableWhilePdfAndDocxStayFile() throws Exception {
        var backend = new LocalArtifactContentStoreBackend(temporary.newFolder("classify-store").getPath());
        var workspace = new RunWorkspaceService(new RoutingArtifactContentStore(List.of(backend)),
                new InMemoryConversationFileRepository(), temporary.newFolder("classify-runs").getPath());
        var context = AgentContext.builder().sessionId("session").requestId("request").traceId("trace").build();
        context.setAttribute("runId", "run-classify");
        workspace.prepare(context, List.of());
        try {
            byte[] office = {'P', 'K', 3, 4, 0, 6, 0, 0};
            var xlsx = workspace.writable(context, "outputs/report.xlsx");
            var docx = workspace.writable(context, "outputs/report.docx");
            var pdf = workspace.writable(context, "outputs/report.pdf");
            Files.write(xlsx, office);
            Files.write(docx, office);
            Files.write(pdf, "%PDF-1.7".getBytes(java.nio.charset.StandardCharsets.UTF_8));
            var saved = new ArrayList<ArtifactLedgerEntity>();
            ArtifactContentWriter writer = request -> new ArtifactStoredContent(request.getContent().length);
            IArtifactLedgerRepository artifacts = mock(IArtifactLedgerRepository.class);
            when(artifacts.findByIdempotencyKey(anyString())).thenReturn(Optional.empty());
            IToolInvocationLedgerRepository invocations = mock(IToolInvocationLedgerRepository.class);
            when(invocations.findByRunId("run-classify")).thenReturn(List.of(ToolInvocationLedgerEntity.builder()
                    .toolInvocationId("invocation").toolCallId("call").toolName("workspace_register").build()));
            LedgerRecordingService ledger = mock(LedgerRecordingService.class);
            when(ledger.recordArtifact(any(), anyBoolean())).thenAnswer(call -> {
                ArtifactLedgerEntity artifact = call.getArgument(0);
                saved.add(artifact);
                return artifact;
            });
            var registration = new WorkspaceArtifactRegistrationService(workspace, writer,
                    mock(ArtifactContentRemover.class), artifacts, invocations, ledger,
                    new RuntimeEventMapper(), RuntimeEventPublisher.noop(), "local_artifact_storage", "");

            registration.register(context, xlsx, "call");
            registration.register(context, pdf, "call");
            registration.register(context, docx, "call");

            assertEquals("table", saved.get(0).getArtifactType());
            assertEquals("spreadsheet", previewKind(saved.get(0)));
            assertEquals("file", saved.get(1).getArtifactType());
            assertEquals("pdf", previewKind(saved.get(1)));
            assertEquals("file", saved.get(2).getArtifactType());
            assertEquals("docx", previewKind(saved.get(2)));
        } finally {
            workspace.finish(context);
        }
    }

    @Test
    public void registersPptxAndLegacyDocPreviewButDocxStaysDocx() throws Exception {
        var backend = new LocalArtifactContentStoreBackend(temporary.newFolder("office-store").getPath());
        var workspace = new RunWorkspaceService(new RoutingArtifactContentStore(List.of(backend)),
                new InMemoryConversationFileRepository(), temporary.newFolder("office-runs").getPath());
        var context = AgentContext.builder().sessionId("session").requestId("request").traceId("trace").build();
        context.setAttribute("runId", "run-office");
        workspace.prepare(context, List.of());
        try {
            byte[] zip = {'P', 'K', 3, 4, 0, 6, 0, 0};
            byte[] ole = {(byte) 0xD0, (byte) 0xCF, 0x11, (byte) 0xE0, (byte) 0xA1, (byte) 0xB1, 0x1A, (byte) 0xE1};
            var pptx = workspace.writable(context, "outputs/阶段五验收.pptx");
            var doc = workspace.writable(context, "outputs/旧版说明.doc");
            var docx = workspace.writable(context, "outputs/report.docx");
            Files.write(pptx, zip);
            Files.write(doc, ole);
            Files.write(docx, zip);

            var saved = new ArrayList<ArtifactLedgerEntity>();
            ArtifactContentWriter writer = request -> new ArtifactStoredContent(request.getContent().length);
            IArtifactLedgerRepository artifacts = mock(IArtifactLedgerRepository.class);
            when(artifacts.findByIdempotencyKey(anyString())).thenReturn(Optional.empty());
            IToolInvocationLedgerRepository invocations = mock(IToolInvocationLedgerRepository.class);
            when(invocations.findByRunId("run-office")).thenReturn(List.of(ToolInvocationLedgerEntity.builder()
                    .toolInvocationId("invocation").toolCallId("call").toolName("workspace_register").build()));
            LedgerRecordingService ledger = mock(LedgerRecordingService.class);
            when(ledger.recordArtifact(any(), anyBoolean())).thenAnswer(call -> {
                ArtifactLedgerEntity artifact = call.getArgument(0);
                saved.add(artifact);
                return artifact;
            });
            var registration = new WorkspaceArtifactRegistrationService(workspace, writer,
                    mock(ArtifactContentRemover.class), artifacts, invocations, ledger,
                    new RuntimeEventMapper(), RuntimeEventPublisher.noop(), "local_artifact_storage", "");

            registration.register(context, pptx, "call");
            registration.register(context, doc, "call");
            registration.register(context, docx, "call");

            assertEquals("file", saved.get(0).getArtifactType());
            assertEquals("pptx", previewKind(saved.get(0)));
            assertEquals("application/vnd.openxmlformats-officedocument.presentationml.presentation",
                    saved.get(0).getMimeType());
            assertEquals("file", saved.get(1).getArtifactType());
            assertEquals("legacy-doc", previewKind(saved.get(1)));
            assertEquals("application/msword", saved.get(1).getMimeType());
            assertEquals("file", saved.get(2).getArtifactType());
            assertEquals("docx", previewKind(saved.get(2)));
        } finally {
            workspace.finish(context);
        }
    }

    private static String previewKind(ArtifactLedgerEntity artifact) {
        return JSON.parseObject(artifact.getMetadataJson()).getJSONObject("preview").getString("kind");
    }

    @Test
    public void bindRuntimeSourcesEnterRegistryAsPrimaryAndCarryToolStepNo() throws Exception {
        List<String> sources = List.of("workspace_register", "host_cli", "canvas_publish",
                "browser", "agent_browser");
        for (String source : sources) {
            String runId = "run-" + source;
            LocalArtifactContentStoreBackend backend =
                    new LocalArtifactContentStoreBackend(temporary.newFolder("store-" + source).getPath());
            RunWorkspaceService workspace = new RunWorkspaceService(
                    new RoutingArtifactContentStore(List.of(backend)),
                    new InMemoryConversationFileRepository(),
                    temporary.newFolder("runs-" + source).getPath());
            AgentContext context = AgentContext.builder().sessionId("session-" + source)
                    .requestId("request-" + source).traceId("trace-" + source).build();
            context.setAttribute("runId", runId);
            context.setAttribute("agentId", "agent-1");
            workspace.prepare(context, List.of());
            try {
                String extension = "browser".equals(source) || "agent_browser".equals(source) ? "png" : "md";
                Path output = workspace.writable(context, "outputs/" + source + "." + extension);
                if ("png".equals(extension)) {
                    Files.write(output, new byte[]{(byte) 137, 80, 78, 71, 13, 10, 26, 10, 0, 0});
                } else {
                    Files.writeString(output, "# " + source);
                }
                IToolInvocationLedgerRepository invocations = mock(IToolInvocationLedgerRepository.class);
                when(invocations.findByRunId(runId)).thenReturn(List.of(ToolInvocationLedgerEntity.builder()
                        .toolInvocationId("inv-" + source).toolCallId("call-" + source)
                        .toolName(source).stepNo(5).build()));
                InMemoryArtifactLedgerRepository artifacts = new InMemoryArtifactLedgerRepository();
                LedgerRecordingService ledger = new LedgerRecordingService(
                        new InMemorySessionLedgerRepository(), new InMemoryRunLedgerRepository(),
                        new InMemoryLlmInvocationLedgerRepository(),
                        new InMemoryToolInvocationLedgerRepository(), artifacts);
                List<RuntimeEventDraft> published = new ArrayList<>();
                WorkspaceArtifactRegistrationService registration = new WorkspaceArtifactRegistrationService(
                        workspace, request -> new ArtifactStoredContent(request.getContent().length),
                        mock(ArtifactContentRemover.class), artifacts, invocations, ledger,
                        new RuntimeEventMapper(), published::add, "local_artifact_storage", "");

                Map<String, Object> result = switch (source) {
                    case "host_cli" -> registration.registerHostCliOutput(context, output, "call-" + source);
                    case "canvas_publish" -> registration.registerCanvasHtml(context, output, "call-" + source);
                    case "browser", "agent_browser" -> registration.registerBrowserScreenshot(
                            context, output, "call-" + source, source);
                    default -> registration.register(context, output, "call-" + source);
                };

                String artifactId = String.valueOf(result.get("artifactId"));
                ArtifactLedgerEntity saved = artifacts.findByArtifactId(artifactId).orElseThrow();
                assertEquals(source, saved.getSourceName());
                var bindings = context.requireArtifactRuntimeRegistry().listDeliverableOutputs();
                assertEquals(1, bindings.size());
                assertEquals(artifactId, bindings.get(0).getDescriptor().getArtifactId());
                assertEquals(source, bindings.get(0).getSource().getToolName());
                ArtifactSelectionResult selection = ArtifactSelectionResult.builder()
                        .summaryText("done").fileList(bindings).explicitSelection(false).build();
                assertEquals("bindRuntime source must be eligible as primary: " + source,
                        artifactId, selection.primaryArtifactId());
                assertEquals(1, published.size());
                ArtifactCreatedPayload payload = (ArtifactCreatedPayload) published.get(0).getPayload();
                assertEquals("stepNo must come from linked tool invocation: " + source,
                        Integer.valueOf(5), payload.getView().getProvenance().getStepNo());
            } finally {
                workspace.finish(context);
            }
        }
    }

    @Test
    public void registersOriginalImageBytesOnceWithTrustedInvocationAndPreview() throws Exception {
        var backend = new LocalArtifactContentStoreBackend(temporary.newFolder("store").getPath());
        var workspace = new RunWorkspaceService(new RoutingArtifactContentStore(List.of(backend)),
                new InMemoryConversationFileRepository(),
                temporary.newFolder("runs").getPath());
        var context = AgentContext.builder().sessionId("session").requestId("request").traceId("trace").build();
        context.setAttribute("runId", "run");
        workspace.prepare(context, List.of());
        try {
            byte[] png = {(byte) 137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0};
            var path = workspace.writable(context, "outputs/chart.png");
            Files.write(path, png);
            var writes = new AtomicInteger();
            var written = new AtomicReference<ArtifactContentWriteRequest>();
            var versions = new ArrayList<byte[]>();
            ArtifactContentWriter writer = request -> {
                writes.incrementAndGet();
                written.set(request);
                versions.add(request.getContent().clone());
                return new ArtifactStoredContent(request.getContent().length);
            };
            InMemoryArtifactLedgerRepository artifacts = new InMemoryArtifactLedgerRepository();
            IToolInvocationLedgerRepository invocations = mock(IToolInvocationLedgerRepository.class);
            when(invocations.findByRunId("run")).thenReturn(List.of(ToolInvocationLedgerEntity.builder()
                    .toolInvocationId("invocation").toolCallId("call").toolName("workspace_register").build()));
            LedgerRecordingService ledger = new LedgerRecordingService(
                    new InMemorySessionLedgerRepository(), new InMemoryRunLedgerRepository(),
                    new InMemoryLlmInvocationLedgerRepository(),
                    new InMemoryToolInvocationLedgerRepository(), artifacts);
            var registration = new WorkspaceArtifactRegistrationService(workspace, writer,
                    mock(ArtifactContentRemover.class), artifacts, invocations, ledger,
                    new RuntimeEventMapper(), RuntimeEventPublisher.noop(), "local_artifact_storage", "");
            String chartId = ArtifactIdentity.logicalArtifactId("run", "outputs/chart.png");

            assertThrows(IllegalArgumentException.class, () -> registration.register(context, path, "untrusted"));
            var first = registration.register(context, path, "call");
            assertEquals(true, first.get("created"));
            assertEquals(false, first.get("updated"));
            assertEquals("created", first.get("reason"));
            var bindings = context.requireArtifactRuntimeRegistry().listDeliverableOutputs();
            assertEquals(1, bindings.size());
            assertEquals(chartId, bindings.get(0).getDescriptor().getArtifactId());
            assertEquals("call", bindings.get(0).getSource().getToolCallId());
            assertEquals("workspace_register", bindings.get(0).getSource().getToolName());
            var duplicate = registration.register(context, path, "call");
            assertEquals(false, duplicate.get("created"));
            assertEquals(false, duplicate.get("updated"));
            assertEquals("duplicate", duplicate.get("reason"));
            assertEquals(1, writes.get());
            assertEquals(1, context.requireArtifactRuntimeRegistry().listDeliverableOutputs().size());
            assertTrue(Arrays.equals(png, written.get().getContent()));
            ArtifactLedgerEntity saved = artifacts.findByArtifactId(chartId).orElseThrow();
            assertEquals("invocation", saved.getToolInvocationId());
            assertEquals("image", JSON.parseObject(saved.getMetadataJson())
                    .getJSONObject("preview").getString("kind"));
            assertEquals("output", saved.getArtifactRole());

            Files.write(path, new byte[]{(byte) 137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3});
            var changed = registration.register(context, path, "call");
            assertEquals(false, changed.get("created"));
            assertEquals(true, changed.get("updated"));
            assertEquals("version_updated", changed.get("reason"));
            assertEquals(chartId, changed.get("artifactId"));
            assertEquals(2, writes.get());
            assertArrayEquals(png, versions.get(0));
            assertArrayEquals(Files.readAllBytes(path), versions.get(1));
            saved = artifacts.findByArtifactId(chartId).orElseThrow();
            assertEquals(chartId, saved.getArtifactId());
            assertEquals(1, context.requireArtifactRuntimeRegistry().listDeliverableOutputs().size());

            var markdown = workspace.writable(context, "outputs/readme.md");
            Files.writeString(markdown, "# Report");
            registration.register(context, markdown, "call");
            ArtifactLedgerEntity markdownSaved = artifacts.findByArtifactId(
                    ArtifactIdentity.logicalArtifactId("run", "outputs/readme.md")).orElseThrow();
            assertEquals("text/markdown", markdownSaved.getMimeType());
            assertEquals("markdown", JSON.parseObject(markdownSaved.getMetadataJson())
                    .getJSONObject("preview").getString("kind"));
            assertEquals(2, context.requireArtifactRuntimeRegistry().listDeliverableOutputs().size());

            var invalid = workspace.writable(context, "outputs/invalid.md");
            Files.write(invalid, new byte[]{(byte) 0xc3, (byte) 0x28});
            registration.register(context, invalid, "call");
            ArtifactLedgerEntity invalidSaved = artifacts.findByArtifactId(
                    ArtifactIdentity.logicalArtifactId("run", "outputs/invalid.md")).orElseThrow();
            assertEquals("application/octet-stream", invalidSaved.getMimeType());
            assertEquals("download-only", JSON.parseObject(invalidSaved.getMetadataJson())
                    .getJSONObject("preview").getString("kind"));
        } finally {
            workspace.finish(context);
        }
    }
}
