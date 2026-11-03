package com.flocier.test.domain.file;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactContentStore;
import com.flocier.domain.agent.runtime.file.MaterialFileAccessResolver;
import com.flocier.domain.agent.runtime.file.RunWorkspaceService;
import com.flocier.domain.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.infrastructure.persistent.memory.InMemoryArtifactLedgerRepository;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.file.Files;
import java.nio.file.FileSystemException;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeNoException;
import static org.mockito.Mockito.mock;

/** 材料工具只接收本轮文件与已授权 Artifact；嵌套引用也不得绕过同一入口。 */
public class MaterialFileAccessResolverTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    @Test
    public void mapsRunOutputBytesWithoutSharingWorkspacePath() throws Exception {
        Fixture fixture = new Fixture();
        try {
            byte[] expected = "name,amount\nAda,4\n".getBytes(java.nio.charset.StandardCharsets.UTF_8);
            Files.write(fixture.workspace.writable(fixture.context, "outputs/table.csv"), expected);
            var prepared = fixture.resolver.prepare(fixture.context, "csv_processor",
                    Map.of("file_path", "outputs/table.csv"));
            assertEquals("@input/0", prepared.arguments().get("file_path"));
            assertArrayEquals(expected, prepared.files().get(0).content());
        } finally { fixture.close(); }
    }

    @Test
    public void mapsRecordedRunInputWithoutGenericAttributeCast() throws Exception {
        Fixture fixture = new Fixture();
        try {
            String fileId = UUID.randomUUID().toString();
            String path = "inputs/" + fileId + "-sample.pdf";
            byte[] expected = "%PDF-1.4\n".getBytes(StandardCharsets.UTF_8);
            Files.write(fixture.workspace.root(fixture.context).resolve(path), expected);
            fixture.context.setAttribute(RunWorkspaceService.FILES_ATTRIBUTE, List.of(
                    new RunWorkspaceService.MaterializedFile(fileId, "sample.pdf", "application/pdf", expected.length, path)));
            String identity = "conversation-file:input:run-material:" + fileId;
            String artifactId = UUID.nameUUIDFromBytes(identity.getBytes(StandardCharsets.UTF_8)).toString();
            fixture.artifacts.save(ArtifactLedgerEntity.builder().artifactId(artifactId)
                    .runId("run-material").sessionId("session-material")
                    .artifactRole("input").deleted(0).build());
            var prepared = fixture.resolver.prepare(fixture.context, "pdf_reader", Map.of("file_path", path));
            assertEquals("@input/0", prepared.arguments().get("file_path"));
            assertArrayEquals(expected, prepared.files().get(0).content());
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
    public void rejectsSymlinkAndParentEscapeBeforeDeliveringBytes() throws Exception {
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
        private final AgentContext context = AgentContext.builder().sessionId("session-material").build();
        private final RunWorkspaceService workspace;
        private final MaterialFileAccessResolver resolver;

        private Fixture() throws Exception {
            ArtifactContentStore store = mock(ArtifactContentStore.class);
            workspace = new RunWorkspaceService(store, temporary.newFolder("runs").getPath());
            context.setAttribute("runId", "run-material");
            workspace.prepare(context, List.of());
            resolver = new MaterialFileAccessResolver(workspace, artifacts, store);
        }

        private void close() { workspace.finish(context); }
    }
}
