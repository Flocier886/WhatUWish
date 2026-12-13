package com.flocier.domain.agent.ledger.service.replay;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.ToolReplayEntry;
import com.flocier.domain.agent.runtime.event.RuntimeEventToolPresentation;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** T-20261212-146：workspace_* 回放保留结构化字段，旧数据降级不报错。 */
public class WorkspaceFileReplayProjectorTest {

    private final DefaultToolReplayProjector fallback = new DefaultToolReplayProjector();
    private final WorkspaceFileReplayProjector projector = new WorkspaceFileReplayProjector(fallback);

    @Test
    public void editReplayKeepsDiffStatsChangeTypeAndHashes() {
        String oldHash = "a".repeat(64);
        String newHash = "b".repeat(64);
        String result = "{\"path\":\"outputs/report.md\",\"changeType\":\"modified\","
                + "\"oldHash\":\"" + oldHash + "\",\"newHash\":\"" + newHash + "\",\"charsBefore\":10,\"charsAfter\":12,"
                + "\"replacements\":1,\"registered\":false,\"diff\":\"@@ -1 +1 @@\\n-a\\n+b\","
                + "\"addedLines\":1,\"removedLines\":1,\"diffTruncated\":false}";
        ToolReplayEntry entry = project("workspace_edit", result);

        JSONObject json = JSON.parseObject(entry.getToolResult());
        assertEquals("outputs/report.md", json.getString("path"));
        assertEquals("modified", json.getString("changeType"));
        assertEquals(oldHash, json.getString("oldHash"));
        assertEquals(newHash, json.getString("newHash"));
        assertEquals("@@ -1 +1 @@\n-a\n+b", json.getString("diff"));
        assertEquals(1, json.getIntValue("addedLines"));
        assertEquals(1, json.getIntValue("removedLines"));
        assertEquals(1, json.getIntValue("replacements"));
        assertFalse(json.getBooleanValue("diffTruncated"));
    }

    @Test
    public void liveAndReplayKeepTheSameFileHashes() {
        String oldHash = "0123456789abcdef".repeat(4);
        String newHash = "fedcba9876543210".repeat(4);
        String result = "{\"path\":\"outputs/report.md\",\"changeType\":\"modified\","
                + "\"oldHash\":\"" + oldHash + "\",\"newHash\":\"" + newHash + "\","
                + "\"addedLines\":1,\"removedLines\":1,\"diff\":\"@@ -1 +1 @@\\n-a\\n+b\"}";
        ToolInvocationLedgerEntity tool = ReplayProjectorTestSupport.tool("tool-1", "run-1", "call-1",
                "workspace_edit", "SUCCESS", ReplayProjectorTestSupport.request("workspace_edit", "{}"),
                ReplayProjectorTestSupport.response(result, "完成"));

        String live = RuntimeEventToolPresentation
                .toolResultFromLedger(tool.getResponsePayloadJson()).text();
        ToolReplayEntry replay = projector.project(ReplayProjectorTestSupport.view(tool), 1);

        JSONObject liveJson = JSON.parseObject(live);
        JSONObject replayJson = JSON.parseObject(replay.getToolResult());
        assertEquals(oldHash, liveJson.getString("oldHash"));
        assertEquals(newHash, liveJson.getString("newHash"));
        assertEquals(oldHash, replayJson.getString("oldHash"));
        assertEquals(newHash, replayJson.getString("newHash"));
    }

    @Test
    public void longDiffIsTruncatedAndMarked() {
        String diff = "x".repeat(13_000);
        String result = "{\"path\":\"outputs/large.md\",\"changeType\":\"modified\",\"diff\":\"" + diff + "\"}";
        ToolReplayEntry entry = project("workspace_edit", result);

        JSONObject json = JSON.parseObject(entry.getToolResult());
        assertEquals(12_000, json.getString("diff").length());
        assertTrue(json.getBooleanValue("diffTruncated"));
        assertFalse(entry.isToolResultTruncated());
    }

    @Test
    public void readListGlobGrepKeepStructuredRows() {
        JSONObject read = JSON.parseObject(project("workspace_read",
                "{\"path\":\"outputs/a.md\",\"startLine\":1,\"lineCount\":2,\"nextLine\":0,"
                        + "\"content\":\"1 | hello\\n2 | world\\n\",\"truncated\":false}").getToolResult());
        assertEquals("outputs/a.md", read.getString("path"));
        assertEquals(1, read.getIntValue("startLine"));
        assertTrue(read.getString("content").contains("hello"));

        JSONObject list = JSON.parseObject(project("workspace_list",
                "{\"path\":\"outputs\",\"entries\":[{\"path\":\"outputs/a.md\",\"type\":\"FILE\",\"bytes\":12}],"
                        + "\"truncated\":false}").getToolResult());
        assertEquals(1, list.getJSONArray("entries").size());
        assertEquals("FILE", list.getJSONArray("entries").getJSONObject(0).getString("type"));

        JSONObject glob = JSON.parseObject(project("workspace_glob",
                "{\"path\":\"outputs\",\"pattern\":\"**/*.md\",\"files\":[\"outputs/a.md\"],"
                        + "\"truncated\":true}").getToolResult());
        assertEquals(1, glob.getJSONArray("files").size());
        assertTrue(glob.getBooleanValue("truncated"));

        JSONObject grep = JSON.parseObject(project("workspace_grep",
                "{\"path\":\"outputs\",\"pattern\":\"hello\",\"matches\":[{\"path\":\"outputs/a.md\","
                        + "\"line\":1,\"text\":\"hello\"}],\"truncated\":false,\"skippedFiles\":2}").getToolResult());
        assertEquals(1, grep.getJSONArray("matches").size());
        assertEquals("outputs/a.md", grep.getJSONArray("matches").getJSONObject(0).getString("path"));
        assertEquals(2, grep.getIntValue("skippedFiles"));
    }

    @Test
    public void absolutePathsOnlyKeepBasenameAndRelativePathsStayUnchanged() {
        ToolReplayEntry windows = project("workspace_write",
                "{\"path\":\"C:\\\\Users\\\\alice\\\\proj\\\\a.md\",\"changeType\":\"created\",\"bytes\":4}");
        assertEquals("a.md", JSON.parseObject(windows.getToolResult()).getString("path"));
        assertFalse(windows.getToolResult().contains("Users/"));
        assertFalse(windows.getToolResult().contains("alice"));
        assertFalse(windows.getToolResult().contains("C:"));

        ToolReplayEntry posix = project("workspace_read",
                "{\"path\":\"/home/alice/proj/b.md\",\"content\":\"hello\"}");
        assertEquals("b.md", JSON.parseObject(posix.getToolResult()).getString("path"));
        assertFalse(posix.getToolResult().contains("home/"));
        assertFalse(posix.getToolResult().contains("alice"));

        ToolReplayEntry relative = project("workspace_edit",
                "{\"path\":\"outputs/c.md\",\"changeType\":\"modified\",\"diff\":\"@@ -1 +1 @@\"}");
        assertEquals("outputs/c.md", JSON.parseObject(relative.getToolResult()).getString("path"));

        ToolReplayEntry dotRelative = project("workspace_read",
                "{\"path\":\"./outputs/d.md\",\"content\":\"hello\"}");
        assertEquals("outputs/d.md", JSON.parseObject(dotRelative.getToolResult()).getString("path"));
    }

    @Test
    public void missingResultFallsBackToDefaultProjection() {
        ToolInvocationLedgerEntity tool = ReplayProjectorTestSupport.tool("tool-1", "run-1", "call-1",
                "workspace_read", "SUCCESS", ReplayProjectorTestSupport.request("workspace_read", "{\"path\":\"a\"}"),
                "{\"llmObservation\":\"旧记录\",\"success\":true}");
        tool.setResponseSummary("旧摘要");
        ToolReplayEntry entry = projector.project(ReplayProjectorTestSupport.view(tool), 1);

        assertEquals("旧记录", entry.getObservation());
        assertNull(entry.getToolResult());
        assertNotNull(entry.getMetadata());
    }

    @Test
    public void malformedResponseJsonFallsBackWithoutThrowing() {
        ToolInvocationLedgerEntity tool = ReplayProjectorTestSupport.tool("tool-bad", "run-1", "call-bad",
                "workspace_edit", "SUCCESS", "{}", "{not-json");
        tool.setResponseSummary("旧摘要");
        ToolReplayEntry entry = projector.project(ReplayProjectorTestSupport.view(tool), 1);

        assertEquals("旧摘要", entry.getObservation());
        assertNull(entry.getToolResult());
    }

    private ToolReplayEntry project(String toolName, String resultJson) {
        ToolInvocationLedgerEntity tool = ReplayProjectorTestSupport.tool("tool-1", "run-1", "call-1",
                toolName, "SUCCESS", ReplayProjectorTestSupport.request(toolName, "{}"),
                ReplayProjectorTestSupport.response(resultJson, "完成"));
        return projector.project(ReplayProjectorTestSupport.view(tool), 1);
    }
}
