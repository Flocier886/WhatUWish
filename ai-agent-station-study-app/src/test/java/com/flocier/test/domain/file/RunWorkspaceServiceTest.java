package com.flocier.test.domain.file;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.impl.WorkspaceFileTool;
import com.flocier.domain.agent.runtime.artifact.content.ArtifactObjectKeyBuilder;
import com.flocier.domain.agent.runtime.file.ConversationFileRecord;
import com.flocier.domain.agent.runtime.file.RunWorkspaceService;
import com.flocier.infrastructure.artifact.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.RoutingArtifactContentStore;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.file.Files;
import java.nio.file.FileSystemException;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeNoException;

public class RunWorkspaceServiceTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    @Test
    public void materializesDistinctBinaryInputsAndCleansRunWorkspace() throws Exception {
        Path storage = temporary.newFolder("storage").toPath();
        LocalArtifactContentStoreBackend backend = new LocalArtifactContentStoreBackend(storage.toString());
        RunWorkspaceService workspaces = new RunWorkspaceService(
                new RoutingArtifactContentStore(List.of(backend)), temporary.newFolder("runs").getPath());
        byte[] first = {0, 1, -1, 10};
        byte[] second = {7, 8, 9};
        ConversationFileRecord a = stored(storage, first, "same.png");
        ConversationFileRecord b = stored(storage, second, "same.png");
        AgentContext context = AgentContext.builder().build();
        var files = workspaces.prepare(context, List.of(a, b));
        assertEquals(2, files.size());
        assertNotEquals(files.get(0).path(), files.get(1).path());
        assertArrayEquals(first, Files.readAllBytes(workspaces.readable(context, files.get(0).path())));
        assertArrayEquals(second, Files.readAllBytes(workspaces.readable(context, files.get(1).path())));
        Path root = workspaces.root(context);
        assertThrows(IllegalArgumentException.class, () -> workspaces.writable(context, files.get(0).path()));
        assertThrows(IllegalArgumentException.class, () -> workspaces.readable(context, "../secret.txt"));
        workspaces.finish(context);
        assertFalse(Files.exists(root));
    }

    @Test
    public void textToolsReturnUsefulPathsAndRejectInputOverwrite() throws Exception {
        LocalArtifactContentStoreBackend backend = new LocalArtifactContentStoreBackend(temporary.newFolder("store").getPath());
        RunWorkspaceService workspaces = new RunWorkspaceService(
                new RoutingArtifactContentStore(List.of(backend)), temporary.newFolder("runs").getPath());
        AgentContext context = AgentContext.builder().build();
        workspaces.prepare(context, List.of());
        try {
            assertTrue(call("workspace_write", workspaces, context,
                    Map.of("path", "outputs/notes.md", "content", "first line\nimportant finding\n")).isSuccess());
            ToolResultPayload read = call("workspace_read", workspaces, context,
                    Map.of("path", "outputs/notes.md", "start_line", 2));
            assertTrue(read.getLlmObservation().contains("important finding"));
            assertTrue(read.getLlmObservation().contains("nextLine"));
            ToolResultPayload repeated = call("workspace_read", workspaces, context,
                    Map.of("path", "outputs/notes.md", "start_line", 2));
            assertTrue(repeated.getLlmObservation().contains("\"unchanged\":true"));
            assertTrue(call("workspace_grep", workspaces, context,
                    Map.of("pattern", "important")).getLlmObservation().contains("outputs/notes.md"));
            assertTrue(call("workspace_glob", workspaces, context,
                    Map.of("pattern", "outputs/*.md")).getLlmObservation().contains("outputs/notes.md"));
            assertFalse(call("workspace_write", workspaces, context,
                    Map.of("path", "inputs/notes.md", "content", "bad")).isSuccess());
        } finally {
            workspaces.finish(context);
        }
    }

    @Test
    public void digestMismatchFailsBeforeAgentCanUseFile() throws Exception {
        Path storage = temporary.newFolder("storage").toPath();
        LocalArtifactContentStoreBackend backend = new LocalArtifactContentStoreBackend(storage.toString());
        RunWorkspaceService workspaces = new RunWorkspaceService(
                new RoutingArtifactContentStore(List.of(backend)), temporary.newFolder("runs").getPath());
        ConversationFileRecord valid = stored(storage, new byte[]{1, 2, 3}, "a.bin");
        ConversationFileRecord wrong = new ConversationFileRecord(valid.fileId(), valid.sessionId(), valid.displayName(),
                valid.mimeType(), valid.fileSize(), "0".repeat(64), valid.storageType(), valid.storageKey(),
                valid.status(), valid.createdAt(), null);
        AgentContext context = AgentContext.builder().build();
        assertThrows(IllegalStateException.class, () -> workspaces.prepare(context, List.of(wrong)));
        assertThrows(IllegalArgumentException.class, () -> workspaces.root(context));
    }

    @Test
    public void rejectsSymbolicLinkWorkspaceEscape() throws Exception {
        LocalArtifactContentStoreBackend backend = new LocalArtifactContentStoreBackend(temporary.newFolder("store-link").getPath());
        RunWorkspaceService workspaces = new RunWorkspaceService(
                new RoutingArtifactContentStore(List.of(backend)), temporary.newFolder("runs-link").getPath());
        AgentContext context = AgentContext.builder().build();
        workspaces.prepare(context, List.of());
        try {
            Path outside = temporary.newFolder("outside").toPath();
            Path link = workspaces.root(context).resolve("outputs/link");
            try {
                Files.createSymbolicLink(link, outside);
            } catch (FileSystemException unsupported) {
                assumeNoException("当前账户没有创建符号链接的权限", unsupported);
            }
            assertThrows(IllegalArgumentException.class, () -> workspaces.writable(context, "outputs/link/escaped.txt"));
            assertThrows(IllegalArgumentException.class, () -> workspaces.readable(context, "outputs/link/escaped.txt"));
        } finally { workspaces.finish(context); }
    }

    @Test
    public void rejectsOversizedWriteAndGlobsOutputFiles() throws Exception {
        LocalArtifactContentStoreBackend backend = new LocalArtifactContentStoreBackend(temporary.newFolder("store-budget").getPath());
        RunWorkspaceService workspaces = new RunWorkspaceService(
                new RoutingArtifactContentStore(List.of(backend)), temporary.newFolder("runs-budget").getPath());
        AgentContext context = AgentContext.builder().build();
        workspaces.prepare(context, List.of());
        try {
            assertThrows(IllegalArgumentException.class, () -> workspaces.checkWriteBudget(context,
                    workspaces.writable(context, "outputs/big.txt"), 33L * 1024 * 1024));
            assertTrue(call("workspace_write", workspaces, context,
                    Map.of("path", "outputs/root.md", "content", "hello")).isSuccess());
            assertTrue(call("workspace_glob", workspaces, context,
                    Map.of("path", "outputs", "pattern", "**/*.md")).getLlmObservation().contains("outputs/root.md"));
        } finally { workspaces.finish(context); }
    }

    @Test
    public void editRequiresCurrentReadAndUniqueMatch() throws Exception {
        LocalArtifactContentStoreBackend backend = new LocalArtifactContentStoreBackend(temporary.newFolder("store-edit").getPath());
        RunWorkspaceService workspaces = new RunWorkspaceService(
                new RoutingArtifactContentStore(List.of(backend)), temporary.newFolder("runs-edit").getPath());
        AgentContext context = AgentContext.builder().build();
        workspaces.prepare(context, List.of());
        try {
            Path path = workspaces.writable(context, "outputs/notes.txt");
            Files.writeString(path, "repeat repeat");
            var edit = Map.<String, Object>of("path", "outputs/notes.txt", "old_string", "repeat", "new_string", "changed");
            assertFalse(call("workspace_edit", workspaces, context, edit).isSuccess());
            assertTrue(call("workspace_read", workspaces, context, Map.of("path", "outputs/notes.txt")).isSuccess());
            assertFalse(call("workspace_edit", workspaces, context, edit).isSuccess());
            Files.writeString(path, "repeat once");
            assertFalse(call("workspace_edit", workspaces, context, edit).isSuccess());
            assertTrue(call("workspace_read", workspaces, context, Map.of("path", "outputs/notes.txt")).isSuccess());
            assertTrue(call("workspace_edit", workspaces, context, edit).isSuccess());
            assertEquals("changed once", Files.readString(path));
        } finally { workspaces.finish(context); }
    }

    @Test
    public void longLineIsRejectedInsteadOfInventingContinuationLines() throws Exception {
        LocalArtifactContentStoreBackend backend = new LocalArtifactContentStoreBackend(temporary.newFolder("store-long").getPath());
        RunWorkspaceService workspaces = new RunWorkspaceService(
                new RoutingArtifactContentStore(List.of(backend)), temporary.newFolder("runs-long").getPath());
        AgentContext context = AgentContext.builder().build();
        workspaces.prepare(context, List.of());
        try {
            Files.writeString(workspaces.writable(context, "outputs/long.txt"), "x".repeat(12000) + "\nnext line\n");
            var result = call("workspace_read", workspaces, context, Map.of("path", "outputs/long.txt"));
            assertFalse(result.isSuccess());
            assertTrue(result.getLlmObservation().contains("单行文本超过读取上限"));
        } finally { workspaces.finish(context); }
    }

    private ConversationFileRecord stored(Path root, byte[] content, String name) throws Exception {
        String id = UUID.randomUUID().toString();
        String key = new ArtifactObjectKeyBuilder("").build(id);
        Path path = root.resolve(key);
        Files.createDirectories(path.getParent());
        Files.write(path, content);
        String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(content));
        return new ConversationFileRecord(id, "session", name, "application/octet-stream", content.length,
                hash, "local_artifact_storage", key, "READY", Instant.now(), null);
    }

    private ToolResultPayload call(String name, RunWorkspaceService workspaces, AgentContext context,
                                   Map<String, Object> args) {
        return (ToolResultPayload) new WorkspaceFileTool(name, workspaces, null).execute(
                ToolInvokeRequest.builder().toolName(name).arguments(args).build(), context);
    }
}
