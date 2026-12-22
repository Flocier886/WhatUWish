package com.flocier.test.domain.file;

import com.flocier.domain.agent.artifact.content.ArtifactContentRemover;
import com.flocier.domain.agent.artifact.content.ArtifactStoredContent;
import com.flocier.domain.agent.ledger.adapter.repository.IToolInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.builtin.WorkspaceFileTool;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactIdentity;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.skill.SkillPathGuard;
import com.flocier.domain.agent.runtime.skill.SkillRuntimeOptions;
import com.flocier.domain.agent.runtime.skill.SkillVirtualPaths;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import com.flocier.domain.agent.runtime.workspace.WorkspaceArtifactRegistrationService;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryConversationFileRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import com.flocier.infrastructure.artifact.adapter.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.service.RoutingArtifactContentStore;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** P1-1：workspace_write / workspace_edit 写到 outputs/ 后自动登记，且与 workspace_register 幂等。 */
public class WorkspaceAutoRegistrationTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    @Test
    public void writeAndEditAutoRegisterSameArtifactAndExplicitRegisterIsIdempotent() throws Exception {
        Fixture fixture = new Fixture();
        try {
            ToolResultPayload written = fixture.call("workspace_write", "write-call", Map.of(
                    "path", "outputs/report.md", "content", "# Report\n"));
            assertTrue(written.getLlmObservation(), written.isSuccess());
            Map<String, Object> writeResult = structured(written);
            String artifactId = ArtifactIdentity.logicalArtifactId("run", "outputs/report.md");
            assertEquals(Boolean.TRUE, writeResult.get("registered"));
            assertEquals(artifactId, writeResult.get("artifactId"));
            assertEquals(Boolean.TRUE, writeResult.get("artifactCreated"));
            assertEquals(List.of(artifactId), written.getArtifactRefs());
            assertTrue(written.getLlmObservation().contains(artifactId));
            assertTrue(written.getLlmObservation().contains("workspace_register"));

            ArtifactLedgerEntity saved = fixture.artifacts.findByArtifactId(artifactId).orElseThrow();
            assertEquals("workspace_write", saved.getSourceName());
            assertEquals("inv-write", saved.getToolInvocationId());
            assertEquals(1, fixture.runtimeDeliverables());
            assertEquals(1, fixture.published.size());

            ToolResultPayload explicit = fixture.call("workspace_register", "register-call",
                    Map.of("path", "outputs/report.md"));
            assertTrue(explicit.getLlmObservation(), explicit.isSuccess());
            Map<String, Object> explicitResult = structured(explicit);
            assertEquals(artifactId, explicitResult.get("artifactId"));
            assertEquals(Boolean.TRUE, explicitResult.get("registered"));
            assertEquals(Boolean.FALSE, explicitResult.get("created"));
            assertEquals(Boolean.FALSE, explicitResult.get("updated"));
            assertEquals("duplicate", explicitResult.get("reason"));
            assertEquals(1, fixture.artifactCount());
            assertEquals(1, fixture.runtimeDeliverables());

            assertTrue(fixture.call("workspace_read", "read-call",
                    Map.of("path", "outputs/report.md")).isSuccess());
            ToolResultPayload edited = fixture.call("workspace_edit", "edit-call", Map.of(
                    "path", "outputs/report.md", "old_string", "# Report", "new_string", "# Report v2"));
            assertTrue(edited.getLlmObservation(), edited.isSuccess());
            Map<String, Object> editResult = structured(edited);
            assertEquals(Boolean.TRUE, editResult.get("registered"));
            assertEquals(artifactId, editResult.get("artifactId"));
            assertEquals(Boolean.TRUE, editResult.get("artifactUpdated"));
            assertEquals("version_updated", editResult.get("registrationReason"));
            assertEquals(List.of(artifactId), edited.getArtifactRefs());
            assertTrue(edited.getLlmObservation().contains(artifactId));
            saved = fixture.artifacts.findByArtifactId(artifactId).orElseThrow();
            assertEquals("workspace_edit", saved.getSourceName());
            assertEquals("inv-edit", saved.getToolInvocationId());
            assertEquals(1, fixture.artifactCount());
            assertEquals(1, fixture.runtimeDeliverables());

            ToolResultPayload explicitAfterEdit = fixture.call("workspace_register", "register-call",
                    Map.of("path", "outputs/report.md"));
            Map<String, Object> duplicateAfterEdit = structured(explicitAfterEdit);
            assertEquals(artifactId, duplicateAfterEdit.get("artifactId"));
            assertEquals("duplicate", duplicateAfterEdit.get("reason"));
            assertEquals(1, fixture.artifactCount());
            assertEquals(1, fixture.runtimeDeliverables());
        } finally {
            fixture.close();
        }
    }

    @Test
    public void skillWritesStayInSkillLibraryAndNeverAutoRegister() throws Exception {
        Path library = temporary.newFolder("skill-auto-register").toPath();
        Path skillDir = Files.createDirectories(library.resolve("demo/references"));
        Files.writeString(skillDir.resolve("guide.md"), "first step\n");
        WorkspaceArtifactRegistrationService registration = mock(WorkspaceArtifactRegistrationService.class);
        SkillVirtualPaths paths = new SkillVirtualPaths(SkillRuntimeOptions.builder().enabled(true)
                .directories(List.of(library.toString())).build(), new SkillPathGuard());
        AgentContext context = AgentContext.builder().build();

        ToolResultPayload write = skillCall("workspace_write", paths, registration, context, "skill-write",
                Map.of("path", "skills/demo/references/new.md", "content", "new reference"));
        assertTrue(write.getLlmObservation(), write.isSuccess());
        assertEquals(Boolean.FALSE, structured(write).get("registered"));
        assertEquals("new reference", Files.readString(skillDir.resolve("new.md")));

        assertTrue(skillCall("workspace_read", paths, registration, context, "skill-read",
                Map.of("path", "skills/demo/references/guide.md")).isSuccess());
        ToolResultPayload edit = skillCall("workspace_edit", paths, registration, context, "skill-edit",
                Map.of("path", "skills/demo/references/guide.md", "old_string", "first", "new_string", "updated"));
        assertTrue(edit.getLlmObservation(), edit.isSuccess());
        assertEquals(Boolean.FALSE, structured(edit).get("registered"));
        assertTrue(Files.readString(skillDir.resolve("guide.md")).contains("updated step"));

        verifyNoInteractions(registration);
    }

    @Test
    public void registrationFailureKeepsWrittenFileAndDegradesWithWorkspaceRegisterHint() throws Exception {
        Path store = temporary.newFolder("store-untrusted").toPath();
        RunWorkspaceService workspace = new RunWorkspaceService(
                new RoutingArtifactContentStore(List.of(new LocalArtifactContentStoreBackend(store.toString()))),
                new InMemoryConversationFileRepository(), temporary.newFolder("runs-untrusted").getPath());
        AgentContext context = AgentContext.builder().sessionId("session-untrusted").requestId("request")
                .traceId("trace").build();
        context.setAttribute("runId", "run-untrusted");
        workspace.prepare(context, List.of());
        try {
            IToolInvocationLedgerRepository invocations = mock(IToolInvocationLedgerRepository.class);
            when(invocations.findByRunId("run-untrusted")).thenReturn(List.of());
            InMemoryArtifactLedgerRepository artifacts = new InMemoryArtifactLedgerRepository();
            LedgerRecordingService ledger = new LedgerRecordingService(
                    new InMemorySessionLedgerRepository(), new InMemoryRunLedgerRepository(),
                    new InMemoryLlmInvocationLedgerRepository(),
                    new InMemoryToolInvocationLedgerRepository(), artifacts);
            WorkspaceArtifactRegistrationService registration = new WorkspaceArtifactRegistrationService(
                    workspace, request -> new ArtifactStoredContent(request.getContent().length),
                    mock(ArtifactContentRemover.class), artifacts, invocations, ledger,
                    new RuntimeEventMapper(), RuntimeEventPublisher.noop(), "local_artifact_storage", "");

            ToolResultPayload written = (ToolResultPayload) new WorkspaceFileTool(
                    "workspace_write", workspace, registration).execute(
                    ToolInvokeRequest.builder().toolName("workspace_write").toolCallId("untrusted-call")
                            .arguments(Map.of("path", "outputs/kept.txt", "content", "kept")).build(),
                    context);

            assertTrue(written.isSuccess());
            Map<String, Object> result = structured(written);
            assertEquals(Boolean.FALSE, result.get("registered"));
            assertEquals("产物登记缺少可信工具调用", result.get("registrationError"));
            assertEquals("调用 workspace_register 交付该文件", result.get("next"));
            assertEquals("kept", Files.readString(workspace.readable(context, "outputs/kept.txt")));
            assertEquals(0, artifacts.findByRunId("run-untrusted").size());
        } finally {
            workspace.finish(context);
        }
    }

    private ToolResultPayload skillCall(String toolName, SkillVirtualPaths paths,
                                        WorkspaceArtifactRegistrationService registration,
                                        AgentContext context, String toolCallId, Map<String, Object> args) {
        return (ToolResultPayload) new WorkspaceFileTool(toolName, null, registration, paths, null)
                .execute(ToolInvokeRequest.builder().toolName(toolName).toolCallId(toolCallId)
                        .arguments(args).build(), context);
    }

    private static Map<String, Object> structured(ToolResultPayload payload) {
        return (Map<String, Object>) payload.getStructuredOutput();
    }

    /** 共享 fixture：workspace + 真实登记服务 + 受影响工具调用的可信 invocation。 */
    private final class Fixture {
        final RunWorkspaceService workspace;
        final AgentContext context;
        final InMemoryArtifactLedgerRepository artifacts = new InMemoryArtifactLedgerRepository();
        final List<RuntimeEventDraft> published = new ArrayList<>();
        final WorkspaceArtifactRegistrationService registration;

        Fixture() throws Exception {
            LocalArtifactContentStoreBackend backend = new LocalArtifactContentStoreBackend(
                    temporary.newFolder("store-auto").getPath());
            workspace = new RunWorkspaceService(new RoutingArtifactContentStore(List.of(backend)),
                    new InMemoryConversationFileRepository(), temporary.newFolder("runs-auto").getPath());
            context = AgentContext.builder().sessionId("session").requestId("request").traceId("trace").build();
            context.setAttribute("runId", "run");
            workspace.prepare(context, List.of());
            IToolInvocationLedgerRepository invocations = mock(IToolInvocationLedgerRepository.class);
            when(invocations.findByRunId("run")).thenReturn(List.of(
                    ToolInvocationLedgerEntity.builder().toolInvocationId("inv-write")
                            .toolCallId("write-call").toolName("workspace_write").stepNo(1).build(),
                    ToolInvocationLedgerEntity.builder().toolInvocationId("inv-edit")
                            .toolCallId("edit-call").toolName("workspace_edit").stepNo(2).build(),
                    ToolInvocationLedgerEntity.builder().toolInvocationId("inv-register")
                            .toolCallId("register-call").toolName("workspace_register").stepNo(3).build()));
            LedgerRecordingService ledger = new LedgerRecordingService(
                    new InMemorySessionLedgerRepository(), new InMemoryRunLedgerRepository(),
                    new InMemoryLlmInvocationLedgerRepository(),
                    new InMemoryToolInvocationLedgerRepository(), artifacts);
            registration = new WorkspaceArtifactRegistrationService(workspace,
                    request -> new ArtifactStoredContent(request.getContent().length),
                    mock(ArtifactContentRemover.class), artifacts, invocations, ledger,
                    new RuntimeEventMapper(), published::add, "local_artifact_storage", "");
        }

        ToolResultPayload call(String toolName, String toolCallId, Map<String, Object> args) {
            return (ToolResultPayload) new WorkspaceFileTool(toolName, workspace, registration).execute(
                    ToolInvokeRequest.builder().toolName(toolName).toolCallId(toolCallId)
                            .arguments(args).build(), context);
        }

        int runtimeDeliverables() {
            return context.requireArtifactRuntimeRegistry().listDeliverableOutputs().size();
        }

        int artifactCount() {
            return artifacts.findByRunId("run").size();
        }

        void close() {
            workspace.finish(context);
        }
    }
}
