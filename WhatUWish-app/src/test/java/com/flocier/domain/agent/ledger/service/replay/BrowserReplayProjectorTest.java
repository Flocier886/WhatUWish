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

/** T-20261212-146：browser 回放保留动作/结果与截图引用，不泄露路径或 base64。 */
public class BrowserReplayProjectorTest {

    private final BrowserReplayProjector projector = new BrowserReplayProjector(new DefaultToolReplayProjector());

    @Test
    public void replayKeepsActionResultAndScreenshotReference() {
        String result = "{\"ok\":true,\"tool\":\"browser\",\"exit_code\":0,\"stdout\":\"{\\\"title\\\":\\\"首页\\\"}\","
                + "\"stderr\":\"\",\"duration_ms\":35,\"truncated\":false,"
                + "\"screenshot\":{\"artifactId\":\"artifact-1\",\"name\":\"browser.png\"}}";
        ToolInvocationLedgerEntity tool = ReplayProjectorTestSupport.tool("tool-1", "run-1", "call-1",
                "browser", "SUCCESS", ReplayProjectorTestSupport.request("browser",
                        "{\"args\":[\"browser\",\"open\",\"https://example.com\"]}"),
                ReplayProjectorTestSupport.response(result, "浏览器操作完成"));

        ToolReplayEntry entry = projector.project(ReplayProjectorTestSupport.view(tool), 1);
        JSONObject json = JSON.parseObject(entry.getToolResult());

        assertEquals("browser open https://example.com", json.getString("command"));
        assertTrue(json.getBooleanValue("ok"));
        assertEquals(0, json.getIntValue("exit_code"));
        assertEquals("artifact-1", json.getJSONObject("screenshot").getString("artifactId"));
        assertEquals("browser.png", json.getJSONObject("screenshot").getString("name"));
    }

    @Test
    public void screenshotLocalPathAndBase64AreNotExposed() {
        String result = "{\"ok\":true,\"tool\":\"browser\",\"exit_code\":0,"
                + "\"stdout\":\"{\\\"title\\\":\\\"首页\\\"}\","
                + "\"screenshot\":{\"artifactId\":\"artifact-1\",\"name\":\"browser.png\","
                + "\"path\":\"C:\\\\tmp\\\\browser.png\",\"imageBase64\":\"iVBORw0KGgo=\"}}";
        ToolReplayEntry entry = project(result);

        assertFalse(entry.getToolResult().contains("C:"));
        assertFalse(entry.getToolResult().contains("iVBORw0KGgo"));
        JSONObject screenshot = JSON.parseObject(entry.getToolResult()).getJSONObject("screenshot");
        assertEquals("artifact-1", screenshot.getString("artifactId"));
        assertEquals("browser.png", screenshot.getString("name"));
    }

    @Test
    public void missingResultFallsBackToDefault() {
        ToolInvocationLedgerEntity tool = ReplayProjectorTestSupport.tool("tool-old", "run-1", "call-old",
                "browser", "SUCCESS", "{}", "{\"llmObservation\":\"旧记录\"}");
        ToolReplayEntry entry = projector.project(ReplayProjectorTestSupport.view(tool), 1);
        assertNull(entry.getToolResult());
        assertEquals("旧记录", entry.getObservation());
    }

    private ToolReplayEntry project(String resultJson) {
        ToolInvocationLedgerEntity tool = ReplayProjectorTestSupport.tool("tool-1", "run-1", "call-1",
                "browser", "SUCCESS", ReplayProjectorTestSupport.request("browser",
                        "{\"args\":[\"browser\",\"screenshot\"]}"),
                ReplayProjectorTestSupport.response(resultJson, "完成"));
        return projector.project(ReplayProjectorTestSupport.view(tool), 1);
    }
}
