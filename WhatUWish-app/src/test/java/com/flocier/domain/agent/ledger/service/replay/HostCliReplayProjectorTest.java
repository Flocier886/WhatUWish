package com.flocier.domain.agent.ledger.service.replay;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.replay.ToolReplayEntry;
import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/** T-20261212-146：host_cli 回放保留 command/exitCode/stdout/stderr 摘要。 */
public class HostCliReplayProjectorTest {

    private final HostCliReplayProjector projector = new HostCliReplayProjector(new DefaultToolReplayProjector());

    @Test
    public void replayKeepsCommandExitCodeAndStreamSummary() {
        String result = "{\"ok\":false,\"tool\":\"twitter\",\"exit_code\":1,"
                + "\"stdout\":\"line one\",\"stderr\":\"boom\",\"duration_ms\":21,"
                + "\"timed_out\":false,\"truncated\":false,"
                + "\"artifacts\":[{\"path\":\"outputs/tweet.json\",\"name\":\"tweet.json\",\"bytes\":12,"
                + "\"registered\":true,\"artifactId\":\"artifact-1\"}]}";
        ToolInvocationLedgerEntity tool = ReplayProjectorTestSupport.tool("tool-1", "run-1", "call-1",
                "host_cli", "FAILED", ReplayProjectorTestSupport.request("host_cli",
                        "{\"tool\":\"twitter\",\"args\":[\"search\",\"rust\"]}"),
                ReplayProjectorTestSupport.response(result, "CLI 执行失败"));
        tool.setErrorCode("host_cli_execution_failed");
        tool.setErrorMessage("CLI 退出码为 1");

        ToolReplayEntry entry = projector.project(ReplayProjectorTestSupport.view(tool), 1);
        JSONObject json = JSON.parseObject(entry.getToolResult());

        assertEquals("twitter search rust", json.getString("command"));
        assertEquals(1, json.getIntValue("exit_code"));
        assertEquals("line one", json.getString("stdout"));
        assertEquals("boom", json.getString("stderr"));
        assertEquals(21, json.getIntValue("duration_ms"));
        assertFalse(json.getBooleanValue("ok"));
        assertEquals(1, json.getJSONArray("artifacts").size());
        assertEquals("outputs/tweet.json", json.getJSONArray("artifacts").getJSONObject(0).getString("path"));
        assertEquals("host_cli_execution_failed", entry.getErrorCode());
    }

    @Test
    public void absoluteArtifactPathsOnlyKeepBasenameAndRelativePathsStayUnchanged() {
        String result = "{\"ok\":true,\"tool\":\"twitter\",\"exit_code\":0,"
                + "\"stdout\":\"\",\"stderr\":\"\",\"artifacts\":["
                + "{\"path\":\"C:\\\\Users\\\\alice\\\\proj\\\\a.txt\",\"name\":\"a.txt\",\"registered\":true},"
                + "{\"path\":\"/home/alice/proj/b.txt\",\"name\":\"b.txt\",\"registered\":true},"
                + "{\"path\":\"outputs/c.txt\",\"name\":\"c.txt\",\"registered\":true}]}";
        ToolReplayEntry entry = project(result);

        JSONObject json = JSON.parseObject(entry.getToolResult());
        assertEquals(3, json.getJSONArray("artifacts").size());
        assertEquals("a.txt", json.getJSONArray("artifacts").getJSONObject(0).getString("path"));
        assertEquals("b.txt", json.getJSONArray("artifacts").getJSONObject(1).getString("path"));
        assertEquals("outputs/c.txt", json.getJSONArray("artifacts").getJSONObject(2).getString("path"));
        assertFalse(entry.getToolResult().contains("Users/"));
        assertFalse(entry.getToolResult().contains("home/"));
        assertFalse(entry.getToolResult().contains("alice"));
        assertFalse(entry.getToolResult().contains("C:"));
        assertFalse(entry.getToolResult().contains("storageKey"));
    }

    @Test
    public void missingResultFallsBackToDefault() {
        ToolInvocationLedgerEntity tool = ReplayProjectorTestSupport.tool("tool-old", "run-1", "call-old",
                "host_cli", "SUCCESS", "{}", "{\"llmObservation\":\"旧记录\"}");
        ToolReplayEntry entry = projector.project(ReplayProjectorTestSupport.view(tool), 1);
        assertNull(entry.getToolResult());
        assertEquals("旧记录", entry.getObservation());
    }

    @Test
    public void longStreamsAreClippedButRemainReadable() {
        String stdout = "line ".repeat(1_000);
        String result = "{\"ok\":true,\"tool\":\"twitter\",\"exit_code\":0,\"stdout\":\"" + stdout + "\"}";
        ToolReplayEntry entry = project(result);
        JSONObject json = JSON.parseObject(entry.getToolResult());
        assertEquals(4_000, json.getString("stdout").length());
        assertTrue(json.containsKey("exit_code"));
    }

    private ToolReplayEntry project(String resultJson) {
        ToolInvocationLedgerEntity tool = ReplayProjectorTestSupport.tool("tool-1", "run-1", "call-1",
                "host_cli", "SUCCESS", ReplayProjectorTestSupport.request("host_cli",
                        "{\"tool\":\"twitter\",\"args\":[\"search\"]}"),
                ReplayProjectorTestSupport.response(resultJson, "完成"));
        return projector.project(ReplayProjectorTestSupport.view(tool), 1);
    }
}
