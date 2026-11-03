package com.flocier.test.domain.file;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentStore;
import com.flocier.domain.agent.runtime.file.MaterialFileAccessResolver;
import com.flocier.domain.agent.runtime.file.RunWorkspaceService;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.infrastructure.persistent.memory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.persistent.memory.InMemoryConversationFileRepository;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.file.Files;
import java.nio.file.FileSystemException;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.nio.charset.StandardCharsets;
import java.io.ByteArrayInputStream;
import java.util.UUID;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeNoException;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** 材料工具接收会话工作区文件与已授权 Artifact；嵌套引用也不得绕过同一入口。 */
public class MaterialFileAccessResolverTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    @Test
    public void mapsRunOutputToSharedWorkspacePath() throws Exception {
        Fixture fixture = new Fixture();
        try {
            byte[] expected = "name,amount\nAda,4\n".getBytes(java.nio.charset.StandardCharsets.UTF_8);
            Files.write(fixture.workspace.writable(fixture.context, "outputs/table.csv"), expected);
            var prepared = fixture.resolver.prepare(fixture.context, "csv_processor",
                    Map.of("file_path", "outputs/table.csv"));
            assertEquals("outputs/table.csv", prepared.arguments().get("file_path"));
            assertEquals("outputs/table.csv", prepared.files().get(0).path());
            assertEquals(fixture.workspace.root(fixture.context).toString(), prepared.workspaceRoot());
        } finally { fixture.close(); }
    }

    @Test
    public void mapsPriorRunOutputWithoutRecreatingIt() throws Exception {
        Fixture fixture = new Fixture();
        AgentContext next = AgentContext.builder().sessionId("session-material").build();
        try {
            Files.writeString(fixture.workspace.writable(fixture.context, "outputs/report.csv"), "name\nAda\n");
            Path root = fixture.workspace.root(fixture.context);
            fixture.workspace.finish(fixture.context);
            next.setAttribute("runId", "next-run");
            fixture.workspace.prepare(next, List.of());
            var prepared = fixture.resolver.prepare(next, "csv_processor",
                    Map.of("file_path", "outputs/report.csv"));
            assertEquals(root.toString(), prepared.workspaceRoot());
            assertEquals("outputs/report.csv", prepared.arguments().get("file_path"));
            assertEquals("name\nAda\n", Files.readString(fixture.workspace.readable(next, "outputs/report.csv")));
        } finally {
            fixture.workspace.finish(next);
            fixture.close();
        }
    }

    @Test
    public void mapsPriorSessionInputWithoutCurrentRunArtifact() throws Exception {
        Fixture fixture = new Fixture();
        try {
            String fileId = UUID.randomUUID().toString();
            String path = "inputs/" + fileId + "-sample.pdf";
            byte[] expected = "%PDF-1.4\n".getBytes(StandardCharsets.UTF_8);
            Files.write(fixture.workspace.root(fixture.context).resolve(path), expected);
            fixture.files.save(new com.flocier.domain.agent.runtime.file.ConversationFileRecord(fileId,
                    "session-material", "sample.pdf", "application/pdf", expected.length,
                    "hash", "local_artifact_storage", "key", "READY", java.time.Instant.now(), null));
            var prepared = fixture.resolver.prepare(fixture.context, "pdf_reader", Map.of("file_path", path));
            assertEquals(path, prepared.arguments().get("file_path"));
            assertEquals(path, prepared.files().get(0).path());
        } finally { fixture.close(); }
    }

    @Test
    public void rejectsNestedUnauthorizedAndDeletedArtifactReferences() throws Exception {
        Fixture fixture = new Fixture();
        try {
            fixture.artifacts.save(artifact("other-session-id", "another-session", 0));
            fixture.artifacts.save(artifact("deleted-id", "session-material", 1));
            for (String id : List.of("other-session-id", "deleted-id")) {
                assertThrows(IllegalArgumentException.class, () -> fixture.resolver.prepare(fixture.context,
                        "sql_query", Map.of("query", "SELECT * FROM sales",
                                "tables", Map.of("sales", Map.of("artifactId", id)))));
            }
            assertThrows(IllegalArgumentException.class, () -> fixture.resolver.prepare(fixture.context,
                    "data_merge", Map.of("left_data", List.of(Map.of("amount", 4)),
                            "right_artifact", "file:///private/table.csv")));
        } finally { fixture.close(); }
    }

    @Test
    public void materializesVisibleArtifactOnceAndReusesItsRunPath() throws Exception {
        Fixture fixture = new Fixture();
        try {
            byte[] content = "name\nAda".getBytes(StandardCharsets.UTF_8);
            fixture.artifacts.save(artifact("saved-id", "session-material", 0));
            when(fixture.store.openDownload(org.mockito.ArgumentMatchers.any())).thenAnswer(
                    ignored -> new ByteArrayInputStream(content));
            var first = fixture.resolver.prepare(fixture.context, "csv_processor",
                    Map.of("artifact", "saved-id"));
            String path = String.valueOf(first.arguments().get("artifact"));
            assertTrue(path.startsWith("inputs/artifacts/saved-id-"));
            assertArrayEquals(content, Files.readAllBytes(fixture.workspace.readable(fixture.context, path)));
            var second = fixture.resolver.prepare(fixture.context, "csv_processor",
                    Map.of("artifact", "saved-id"));
            assertEquals(path, second.arguments().get("artifact"));
            org.mockito.Mockito.verify(fixture.store, org.mockito.Mockito.times(1))
                    .openDownload(org.mockito.ArgumentMatchers.any());
        } finally { fixture.close(); }
    }

    @Test
    public void rejectsSymlinkAndParentEscapeBeforeResolvingPaths() throws Exception {
        Fixture fixture = new Fixture();
        try {
            Path outside = temporary.newFolder("outside").toPath();
            Files.writeString(outside.resolve("private.csv"), "secret");
            Path link = fixture.workspace.root(fixture.context).resolve("outputs/link");
            try { Files.createSymbolicLink(link, outside); }
            catch (FileSystemException unsupported) { assumeNoException(unsupported); }
            assertThrows(IllegalArgumentException.class, () -> fixture.resolver.prepare(fixture.context,
                    "csv_processor", Map.of("file_path", "outputs/link/private.csv")));
            assertThrows(IllegalArgumentException.class, () -> fixture.resolver.prepare(fixture.context,
                    "csv_processor", Map.of("file_path", "outputs/../private.csv")));
        } finally { fixture.close(); }
    }

    private static ArtifactLedgerEntity artifact(String id, String sessionId, int deleted) {
        return ArtifactLedgerEntity.builder().artifactId(id).sessionId(sessionId)
                .artifactRole("output").visibility("visible").deleted(deleted)
                .storageType("local_artifact_storage").storageKey("v1/artifacts/" + id + "/content")
                .fileName("table.csv").fileSize(8L).build();
    }

    private final class Fixture {
        private final InMemoryArtifactLedgerRepository artifacts = new InMemoryArtifactLedgerRepository();
        private final InMemoryConversationFileRepository files = new InMemoryConversationFileRepository();
        private final AgentContext context = AgentContext.builder().sessionId("session-material").build();
        private final RunWorkspaceService workspace;
        private final ArtifactContentStore store = mock(ArtifactContentStore.class);
        private final MaterialFileAccessResolver resolver;

        private Fixture() throws Exception {
            files.createSession(new com.flocier.domain.agent.runtime.file.ConversationFileSession(
                    "session-material", "token", java.time.Instant.now(), java.time.Instant.now().plusSeconds(3600)));
            workspace = new RunWorkspaceService(store, files, temporary.newFolder("runs").getPath());
            context.setAttribute("runId", "run-material");
            workspace.prepare(context, List.of());
            resolver = new MaterialFileAccessResolver(workspace, artifacts, store);
        }

        private void close() { workspace.finish(context); }
    }
}
