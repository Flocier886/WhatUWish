package com.flocier.test.domain.file;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.builtin.WorkspaceFileTool;
import com.flocier.domain.agent.runtime.workspace.RunWorkspaceService;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryConversationFileRepository;
import com.flocier.infrastructure.artifact.adapter.LocalArtifactContentStoreBackend;
import com.flocier.infrastructure.artifact.service.RoutingArtifactContentStore;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.*;

/**
 * workspace_edit / workspace_write 的 diff 契约与压缩后读状态清理。
 * 全程使用临时目录 + 内存仓库，不启动 Spring、不连数据库。
 */
public class WorkspaceEditDiffTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    @Test
    public void editReturnsUnifiedDiffAndHashesWithoutLeakingItToObservation() throws Exception {
        Fixture fixture = fixture("edit-single");
        try {
            Files.writeString(fixture.path("outputs/notes.txt"),
                    "alpha\nbravo\ncharlie\ndelta\n", StandardCharsets.UTF_8);
            ToolResultPayload read = fixture.call("workspace_read", Map.of("path", "outputs/notes.txt"));
            assertTrue(read.getLlmObservation(), read.isSuccess());

            ToolResultPayload edit = fixture.call("workspace_edit", Map.of(
                    "path", "outputs/notes.txt", "old_string", "charlie", "new_string", "CHARLIE"));
            assertTrue(edit.getLlmObservation(), edit.isSuccess());
            Map<String, Object> structured = structured(edit);

            assertEquals("modified", structured.get("changeType"));
            assertEquals(1, structured.get("addedLines"));
            assertEquals(1, structured.get("removedLines"));
            assertEquals(Boolean.FALSE, structured.get("diffTruncated"));
            assertTrue(String.valueOf(structured.get("diff")).startsWith("--- a/outputs/notes.txt\n"));
            assertTrue(String.valueOf(structured.get("diff")).contains("@@ -1,4 +1,4 @@"));
            assertEquals(64, String.valueOf(structured.get("oldHash")).length());
            assertEquals(64, String.valueOf(structured.get("newHash")).length());
            assertNotEquals(structured.get("oldHash"), structured.get("newHash"));
            // 完整 diff 只进 structured output，observation 仍是可执行短文本。
            assertFalse(edit.getLlmObservation().contains("@@"));
            assertFalse(edit.getLlmObservation().contains("CHARLIE\n"));
            assertEquals("alpha\nbravo\nCHARLIE\ndelta\n",
                    Files.readString(fixture.path("outputs/notes.txt"), StandardCharsets.UTF_8));
        } finally {
            fixture.close();
        }
    }

    @Test
    public void editReplaceAllReturnsAllChangesAndKeepsObservationCompact() throws Exception {
        Fixture fixture = fixture("edit-all");
        try {
            StringBuilder original = new StringBuilder();
            for (int line = 1; line <= 30; line++) {
                original.append("value ").append(line).append('\n');
            }
            Files.writeString(fixture.path("outputs/all.txt"), original.toString(), StandardCharsets.UTF_8);
            assertTrue(fixture.call("workspace_read", Map.of("path", "outputs/all.txt")).isSuccess());

            ToolResultPayload edit = fixture.call("workspace_edit", Map.of(
                    "path", "outputs/all.txt", "old_string", "value",
                    "new_string", "item", "replace_all", true));
            assertTrue(edit.getLlmObservation(), edit.isSuccess());
            Map<String, Object> structured = structured(edit);

            assertEquals(30, structured.get("replacements"));
            assertEquals(30, structured.get("addedLines"));
            assertEquals(30, structured.get("removedLines"));
            assertTrue(edit.getLlmObservation().contains("+30/-30"));
            assertFalse(edit.getLlmObservation().contains("@@"));
        } finally {
            fixture.close();
        }
    }

    @Test
    public void editCrlfFileProducesFaithfulDiff() throws Exception {
        Fixture fixture = fixture("edit-crlf");
        try {
            Files.writeString(fixture.path("outputs/crlf.txt"),
                    "alpha\r\nbravo\r\ncharlie\r\n", StandardCharsets.UTF_8);
            assertTrue(fixture.call("workspace_read", Map.of("path", "outputs/crlf.txt")).isSuccess());

            ToolResultPayload edit = fixture.call("workspace_edit", Map.of(
                    "path", "outputs/crlf.txt", "old_string", "bravo\r\n", "new_string", "BRAVO\r\n"));
            assertTrue(edit.getLlmObservation(), edit.isSuccess());
            Map<String, Object> structured = structured(edit);

            assertEquals(1, structured.get("addedLines"));
            assertEquals(1, structured.get("removedLines"));
            assertTrue(String.valueOf(structured.get("diff")).contains("-bravo\r\n"));
            assertTrue(String.valueOf(structured.get("diff")).contains("+BRAVO\r\n"));
        } finally {
            fixture.close();
        }
    }

    @Test
    public void writeCreateOverwriteAndUnchangedHaveDistinctContracts() throws Exception {
        Fixture fixture = fixture("write-states");
        try {
            ToolResultPayload created = fixture.call("workspace_write",
                    Map.of("path", "outputs/draft.md", "content", "first line\nsecond line\n"));
            assertTrue(created.getLlmObservation(), created.isSuccess());
            Map<String, Object> createdData = structured(created);
            assertEquals("created", createdData.get("changeType"));
            assertNull(createdData.get("diff"));
            assertTrue(createdData.get("contentSummary") instanceof Map<?, ?>);
            Map<?, ?> summary = (Map<?, ?>) createdData.get("contentSummary");
            assertEquals(2, summary.get("lines"));
            assertEquals(64, String.valueOf(createdData.get("newHash")).length());

            ToolResultPayload modified = fixture.call("workspace_write",
                    Map.of("path", "outputs/draft.md", "content", "first line\nCHANGED second line\n"));
            assertTrue(modified.getLlmObservation(), modified.isSuccess());
            Map<String, Object> modifiedData = structured(modified);
            assertEquals("modified", modifiedData.get("changeType"));
            assertEquals(1, modifiedData.get("addedLines"));
            assertEquals(1, modifiedData.get("removedLines"));
            assertTrue(String.valueOf(modifiedData.get("diff")).contains("@@ -1,2 +1,2 @@"));
            assertEquals(64, String.valueOf(modifiedData.get("oldHash")).length());
            assertNotEquals(modifiedData.get("oldHash"), modifiedData.get("newHash"));
            assertFalse(modified.getLlmObservation().contains("@@"));

            ToolResultPayload unchanged = fixture.call("workspace_write",
                    Map.of("path", "outputs/draft.md", "content", "first line\nCHANGED second line\n"));
            Map<String, Object> unchangedData = structured(unchanged);
            assertEquals("unchanged", unchangedData.get("changeType"));
            assertNull(unchangedData.get("diff"));
            assertEquals(unchangedData.get("oldHash"), unchangedData.get("newHash"));
            assertTrue(unchanged.getLlmObservation().contains("内容未变化"));
        } finally {
            fixture.close();
        }
    }

    @Test
    public void compressedContextClearsReadStateButUncompressedDedupStillWorks() throws Exception {
        Fixture fixture = fixture("read-state");
        try {
            Files.writeString(fixture.path("outputs/state.txt"), "alpha\nbravo\n", StandardCharsets.UTF_8);
            Map<String, Object> first = structured(
                    fixture.call("workspace_read", Map.of("path", "outputs/state.txt")));
            assertFalse(Boolean.TRUE.equals(first.get("unchanged")));
            assertTrue(String.valueOf(first.get("content")).contains("alpha"));

            Map<String, Object> repeated = structured(
                    fixture.call("workspace_read", Map.of("path", "outputs/state.txt")));
            assertTrue("未压缩时仍应去重", Boolean.TRUE.equals(repeated.get("unchanged")));

            fixture.context.setAttribute("keep.me", "untouched");
            fixture.context.clearWorkspaceReadState();

            Map<String, Object> afterCompaction = structured(
                    fixture.call("workspace_read", Map.of("path", "outputs/state.txt")));
            assertFalse("压缩后第一次读取不得返回 unchanged",
                    Boolean.TRUE.equals(afterCompaction.get("unchanged")));
            assertTrue(String.valueOf(afterCompaction.get("content")).contains("alpha"));
            assertEquals("untouched", fixture.context.getAttribute("keep.me"));
        } finally {
            fixture.close();
        }
    }

    @Test
    public void compactionInvalidatesReadDedupButSameRangeReadReturnsContent() throws Exception {
        Fixture fixture = fixture("read-state-compaction");
        try {
            Files.writeString(fixture.path("outputs/state.txt"), "alpha\nbravo\n", StandardCharsets.UTF_8);
            assertFalse(Boolean.TRUE.equals(structured(
                    fixture.call("workspace_read", Map.of("path", "outputs/state.txt"))).get("unchanged")));

            // 压缩替换上下文：旧正文可能已不在模型上下文中。
            fixture.context.invalidateWorkspaceReadStateContent();

            Map<String, Object> afterCompaction = structured(
                    fixture.call("workspace_read", Map.of("path", "outputs/state.txt")));
            assertFalse("压缩后同范围读取不得返回 unchanged",
                    Boolean.TRUE.equals(afterCompaction.get("unchanged")));
            assertTrue(String.valueOf(afterCompaction.get("content")).contains("alpha"));

            // 新一次读取重新建立去重状态，未压缩时行为不变。
            assertTrue("重新读取后同范围仍应去重", Boolean.TRUE.equals(structured(
                    fixture.call("workspace_read", Map.of("path", "outputs/state.txt"))).get("unchanged")));
        } finally {
            fixture.close();
        }
    }

    @Test
    public void compactionKeepsHashValidationForUnchangedFileEdit() throws Exception {
        Fixture fixture = fixture("read-state-edit");
        try {
            Files.writeString(fixture.path("outputs/state.txt"), "alpha\nbravo\n", StandardCharsets.UTF_8);
            assertTrue(fixture.call("workspace_read", Map.of("path", "outputs/state.txt")).isSuccess());

            // 压缩后不重新读取：文件未变化，hash 校验仍应允许安全编辑。
            fixture.context.invalidateWorkspaceReadStateContent();

            ToolResultPayload edit = fixture.call("workspace_edit", Map.of(
                    "path", "outputs/state.txt", "old_string", "bravo", "new_string", "BRAVO"));
            assertTrue(edit.getErrorMessage(), edit.isSuccess());
            assertEquals("alpha\nBRAVO\n",
                    Files.readString(fixture.path("outputs/state.txt"), StandardCharsets.UTF_8));
        } finally {
            fixture.close();
        }
    }

    @Test
    public void compactionStillRejectsEditWhenFileChangedAfterRead() throws Exception {
        Fixture fixture = fixture("read-state-changed");
        try {
            Files.writeString(fixture.path("outputs/state.txt"), "alpha\nbravo\n", StandardCharsets.UTF_8);
            assertTrue(fixture.call("workspace_read", Map.of("path", "outputs/state.txt")).isSuccess());
            Files.writeString(fixture.path("outputs/state.txt"), "alpha\nBRAVO\nexternal\n", StandardCharsets.UTF_8);

            fixture.context.invalidateWorkspaceReadStateContent();

            ToolResultPayload edit = fixture.call("workspace_edit", Map.of(
                    "path", "outputs/state.txt", "old_string", "bravo", "new_string", "CHARLIE"));
            assertFalse("文件在读取后已变化，压缩不得绕过 hash 校验", edit.isSuccess());
            assertTrue(String.valueOf(edit.getErrorMessage()).contains("已变化"));
        } finally {
            fixture.close();
        }
    }

    @Test
    public void uncompressedUnchangedAndUnreadEditKeepExistingBehavior() throws Exception {
        Fixture fixture = fixture("read-state-regression");
        try {
            Files.writeString(fixture.path("outputs/state.txt"), "alpha\nbravo\n", StandardCharsets.UTF_8);
            assertTrue(fixture.call("workspace_read", Map.of("path", "outputs/state.txt")).isSuccess());
            assertTrue("无压缩时同范围未变化仍返回 unchanged", Boolean.TRUE.equals(structured(
                    fixture.call("workspace_read", Map.of("path", "outputs/state.txt"))).get("unchanged")));

            Files.writeString(fixture.path("outputs/unread.txt"), "never read\n", StandardCharsets.UTF_8);
            ToolResultPayload unreadEdit = fixture.call("workspace_edit", Map.of(
                    "path", "outputs/unread.txt", "old_string", "never", "new_string", "NEVER"));
            assertFalse("未读取的文件仍拒绝编辑", unreadEdit.isSuccess());
            assertTrue(String.valueOf(unreadEdit.getErrorMessage()).contains("workspace_read"));
        } finally {
            fixture.close();
        }
    }

    @Test
    public void writeOnExistingBinaryFileStillSucceedsWithoutFakeDiff() throws Exception {
        Fixture fixture = fixture("write-binary");
        try {
            Files.write(fixture.path("outputs/data.bin"), new byte[]{0, 1, 2, 3});
            ToolResultPayload result = fixture.call("workspace_write",
                    Map.of("path", "outputs/data.bin", "content", "plain text\n"));
            assertTrue(result.getLlmObservation(), result.isSuccess());
            Map<String, Object> data = structured(result);
            assertEquals("modified", data.get("changeType"));
            assertNull(data.get("diff"));
            assertEquals(Boolean.TRUE, data.get("diffUnavailable"));
        } finally {
            fixture.close();
        }
    }

    // ------------------------------------------------------------------ fixture

    private Fixture fixture(String name) throws Exception {
        Path storage = temporary.newFolder(name + "-store").toPath();
        LocalArtifactContentStoreBackend backend = new LocalArtifactContentStoreBackend(storage.toString());
        RunWorkspaceService workspaces = new RunWorkspaceService(
                new RoutingArtifactContentStore(List.of(backend)),
                new InMemoryConversationFileRepository(),
                temporary.newFolder(name + "-runs").getPath());
        AgentContext context = AgentContext.builder().sessionId("session").build();
        workspaces.prepare(context, List.of());
        return new Fixture(workspaces, context);
    }

    private static Map<String, Object> structured(ToolResultPayload payload) {
        assertTrue(payload.getLlmObservation(), payload.isSuccess());
        assertTrue(payload.getStructuredOutput() instanceof Map<?, ?>);
        @SuppressWarnings("unchecked")
        Map<String, Object> map = (Map<String, Object>) payload.getStructuredOutput();
        return map;
    }

    private static final class Fixture {
        private final RunWorkspaceService workspaces;
        private final AgentContext context;

        private Fixture(RunWorkspaceService workspaces, AgentContext context) {
            this.workspaces = workspaces;
            this.context = context;
        }

        private Path path(String relative) {
            return workspaces.writable(context, relative);
        }

        private ToolResultPayload call(String toolName, Map<String, Object> arguments) {
            return (ToolResultPayload) new WorkspaceFileTool(toolName, workspaces, null).execute(
                    ToolInvokeRequest.builder().toolName(toolName).arguments(arguments).build(), context);
        }

        private void close() {
            workspaces.finish(context);
        }
    }
}
