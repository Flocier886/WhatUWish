package com.flocier.test.domain.tool;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.DefaultToolRunner;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.agent.tool.ToolObservationBudget;
import com.flocier.domain.agent.runtime.agent.tool.ToolObservationText;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.builtin.SessionSearchTool;
import com.flocier.domain.agent.runtime.agent.tool.canvas.GetHtmlCanvasGuideTool;
import com.flocier.domain.agent.runtime.agent.tool.cli.CliObservationText;
import com.flocier.domain.agent.runtime.agent.tool.genui.GetGenuiGuideTool;
import com.flocier.domain.agent.runtime.agent.tool.genui.ListUiComponentsTool;
import com.flocier.domain.agent.runtime.memory.search.SessionSearchService;
import org.junit.Assert;
import org.junit.Test;

import java.util.List;
import java.util.Map;

/** T-25：模型可读 observation 的 golden 契约（不是 UI resultSummary）。 */
public class T25ObservationGoldenTest {

    @Test
    public void browserAndCliSuccessObservationsAreReadableNotJson() {
        Map<String, Object> fields = Map.of(
                "ok", true, "tool", "browser", "exit_code", 0, "duration_ms", 1200,
                "stdout", "{\"title\":\"Relay Public OK\",\"status\":\"GET /public -> 200\","
                        + "\"data\":[1,2,3],\"url\":\"https://example.test/public?token=secret\"}",
                "stderr", "", "timed_out", false, "truncated", false,
                "screenshot", Map.of("name", "browser-shot.png"));

        String browser = CliObservationText.browser(fields, false);
        Assert.assertTrue(browser.startsWith("浏览器执行完成"));
        Assert.assertTrue(browser.contains("Relay Public OK"));
        Assert.assertTrue(browser.contains("GET /public -> 200"));
        Assert.assertTrue(browser.contains("browser-shot.png"));
        Assert.assertFalse(browser.startsWith("{"));
        Assert.assertFalse(browser.contains("\"stdout\""));
        Assert.assertFalse(browser.contains("token=secret"));
        Assert.assertTrue(browser.contains("[参数已隐藏]"));

        Map<String, Object> cli = Map.of(
                "ok", true, "tool", "twitter", "exit_code", 0, "duration_ms", 500,
                "stdout", "line one\nline two\nline three", "stderr", "", "timed_out", false,
                "artifacts", List.of(Map.of("name", "out.txt", "registered", true)));
        String host = CliObservationText.hostCli(cli);
        Assert.assertTrue(host.startsWith("CLI 执行完成：twitter"));
        Assert.assertTrue(host.contains("line one"));
        Assert.assertTrue(host.contains("out.txt"));
        Assert.assertFalse(host.startsWith("{"));
        Assert.assertFalse(host.contains("{\"ok\""));
    }

    @Test
    public void guideAndCatalogToolsReturnReadableText() {
        ToolResultPayload canvas = (ToolResultPayload) new GetHtmlCanvasGuideTool().execute(null, null);
        Assert.assertTrue(canvas.getLlmObservation().startsWith("HTML Canvas 指南："));
        Assert.assertFalse(canvas.getLlmObservation().strip().startsWith("{"));

        ToolResultPayload genui = (ToolResultPayload) new GetGenuiGuideTool().execute(null, null);
        Assert.assertTrue(genui.getLlmObservation().startsWith("GenUI 指南："));
        Assert.assertFalse(genui.getLlmObservation().strip().startsWith("{"));

        ToolResultPayload components = (ToolResultPayload) new ListUiComponentsTool().execute(null, null);
        Assert.assertTrue(components.getLlmObservation().startsWith("可用 UI 组件"));
        Assert.assertTrue(components.getLlmObservation().contains("components:"));
    }

    @Test
    public void sessionSearchObservationIsReadableHistoryEvidence() {
        SessionSearchService service = request -> Map.of(
                "success", true, "mode", "discover", "count", 1,
                "results", List.of(Map.of("matched_role", "user", "snippet", "预算为什么总在最后一周讨论？")));
        SessionSearchTool tool = new SessionSearchTool(service);
        AgentContext context = AgentContext.builder().sessionId("s").requestId("r").traceId("t")
                .userId("user-a").build();
        ToolInvokeRequest request = ToolInvokeRequest.builder().toolName("session_search").toolCallId("c")
                .arguments(Map.of("query", "预算")).build();

        ToolResultPayload payload = (ToolResultPayload) tool.execute(request, context);

        Assert.assertTrue(payload.isSuccess());
        Assert.assertTrue(payload.getLlmObservation().contains("历史会话查询结果"));
        Assert.assertTrue(payload.getLlmObservation().contains("预算为什么总在最后一周讨论？"));
        Assert.assertFalse(payload.getLlmObservation().strip().startsWith("{"));
    }

    @Test
    public void jsonObservationAndLegacyPayloadAreSerializedAsIndentedKeyValue() {
        String converted = ToolObservationText.readable(
                "{\"result\":{\"rows\":2,\"files\":[\"a.txt\",\"b.txt\"]},\"ok\":true}");
        Assert.assertTrue(converted.contains("result:"));
        Assert.assertTrue(converted.contains("rows: 2"));
        Assert.assertTrue(converted.contains("- a.txt"));
        Assert.assertFalse(converted.strip().startsWith("{"));

        String legacy = ToolObservationText.serialize(Map.of(
                "status", "ok", "nested", Map.of("count", 3, "name", "report")));
        Assert.assertTrue(legacy.contains("status: ok"));
        Assert.assertTrue(legacy.contains("nested:"));
        Assert.assertTrue(legacy.contains("count: 3"));
        Assert.assertFalse(legacy.startsWith("{"));
    }

    @Test
    public void modelSanitizerRemovesStoragePathsSecretsAndUrlQuery() {
        String sanitized = ToolObservationText.sanitizeForModel(
                "storageKey=v1/artifacts/x path=C:\\Users\\alice\\secret.txt "
                        + "url=https://example.test/path?q=spring&token=abc Authorization: Bearer abc.def");
        Assert.assertFalse(sanitized.contains("v1/artifacts"));
        Assert.assertFalse(sanitized.contains("C:\\"));
        Assert.assertFalse(sanitized.contains("token=abc"));
        Assert.assertFalse(sanitized.contains("Bearer abc.def"));
        Assert.assertTrue(sanitized.contains("[内部定位]"));
        Assert.assertTrue(sanitized.contains("[内部路径]"));
        Assert.assertTrue(sanitized.contains("[密钥]"));
        Assert.assertTrue(sanitized.contains("q=spring"));
        Assert.assertTrue(sanitized.contains("token=[参数已隐藏]"));
    }

    @Test
    public void oversizedObservationStillFallsBackToBudgetMarker() {
        String bounded = ToolObservationBudget.apply(null, "code_execution", "x".repeat(40_000));
        Assert.assertTrue(bounded.length() < 40_000);
        Assert.assertTrue(bounded.contains("[output truncated]"));
    }

    @Test
    public void browserFailureObservationShowsStructuredErrorReasonNotFieldCount() {
        Map<String, Object> fields = Map.of(
                "ok", false, "tool", "browser", "exit_code", 1, "duration_ms", 2000,
                "stdout", "{\"ok\":false,\"error\":{\"code\":\"COMMAND_EXEC\","
                        + "\"message\":\"Pre-navigation to https://www.bilibili.com failed: Navigation rejected\","
                        + "\"help\":\"Reconnect the extension and retry\",\"exitCode\":1,"
                        + "\"cause\":\"Navigation rejected token=SECRET_TOKEN\"}}",
                "stderr", "noise cookie=COOKIE_SECRET", "timed_out", false, "truncated", false);

        String browser = CliObservationText.browser(fields, false);

        Assert.assertTrue(browser.startsWith("浏览器执行失败"));
        Assert.assertTrue(browser.contains(
                "错误：COMMAND_EXEC — Pre-navigation to https://www.bilibili.com failed: Navigation rejected"));
        Assert.assertTrue(browser.contains("提示：Reconnect the extension and retry"));
        Assert.assertFalse(browser.contains("对象（"));
        Assert.assertFalse(browser.contains("SECRET_TOKEN"));
        Assert.assertFalse(browser.contains("COOKIE_SECRET"));
        Assert.assertTrue(browser.contains("退出码 1"));
    }

    @Test
    public void cliJsonSummaryIsBoundedAndPluginWarningsAreFiltered() {
        String noisy = "⚠  Plugin .plugin-a/cmd.js: cli is not defined\n"
                + "Update available: v1.8.8 → v2.0.3\n"
                + "✖  selector not found";
        Map<String, Object> fields = Map.of(
                "ok", true, "tool", "browser", "exit_code", 1, "duration_ms", 900,
                "stdout", "{\"blob\":\"" + "x".repeat(5000) + "\",\"items\":["
                        + "{\"title\":\"" + "y".repeat(400) + "\"},"
                        + "{\"title\":\"" + "z".repeat(400) + "\"}]}",
                "stderr", noisy, "timed_out", false);

        String browser = CliObservationText.browser(fields, true);

        Assert.assertFalse(browser.contains("cmd.js: cli is not defined"));
        Assert.assertFalse(browser.contains("Update available:"));
        Assert.assertTrue(browser.contains("selector not found"));
        Assert.assertFalse(browser.contains("x".repeat(2000)));
        Assert.assertTrue(browser.length() < 3000);
    }

    @Test
    public void familyGuardMatrixTurnsRepresentativeJsonIntoReadableKeyValue() {
        Map<String, String> samples = Map.of(
                "workspace_read", "{\"path\":\"README.md\",\"content\":\"hello\",\"truncated\":false}",
                "code_execution", "{\"exitCode\":0,\"stdout\":\"36\",\"outputs\":[]}",
                "web_search", "{\"query\":\"spring ai\",\"results\":[{\"title\":\"Tools\"}]}",
                "mcp", "{\"contents\":[{\"type\":\"text\",\"text\":\"ok\"}]}",
                "artifact_read", "{\"fileName\":\"x.txt\",\"contentLength\":12}",
                "code_interpreter", "{\"status\":\"success\",\"outputFiles\":[\"a.md\"]}");
        for (Map.Entry<String, String> sample : samples.entrySet()) {
            String observation = ToolObservationText.sanitizeForModel(
                    ToolObservationText.readable(sample.getValue()));
            Assert.assertFalse(sample.getKey() + " 仍是 JSON: " + observation,
                    observation.strip().startsWith("{"));
            Assert.assertTrue(sample.getKey() + " 缺少键值文本: " + observation,
                    observation.contains(":"));
        }
    }

    @Test
    public void defaultToolRunnerMarksLegacyPayloadAndGuardsRawJsonObservation() {
        DefaultToolRunner runner = new DefaultToolRunner();
        AgentContext context = AgentContext.builder().requestId("r").traceId("t").build();

        ToolExecutionResult legacy = runner.run(
                new ToolCollection(List.of(new LegacyMapTool())),
                ToolInvokeRequest.builder().toolName("legacy_tool").toolCallId("c1").build(),
                context);
        Assert.assertTrue(legacy.isSuccess());
        Assert.assertTrue(legacy.getLlmObservation().startsWith("legacy 工具结果（已转换为可读键值文本）："));
        Assert.assertTrue(legacy.getLlmObservation().contains("rows: 2"));
        Assert.assertFalse(legacy.getLlmObservation().strip().startsWith("{"));

        ToolExecutionResult guarded = runner.run(
                new ToolCollection(List.of(new RawJsonTool())),
                ToolInvokeRequest.builder().toolName("workspace_read").toolCallId("c2").build(),
                context);
        Assert.assertTrue(guarded.isSuccess());
        Assert.assertFalse(guarded.getLlmObservation().strip().startsWith("{"));
        Assert.assertTrue(guarded.getLlmObservation().contains("content: hello"));
    }

    private static final class LegacyMapTool implements BaseTool {
        @Override public String name() { return "legacy_tool"; }
        @Override public String description() { return "legacy"; }
        @Override public Object params() { return Map.of(); }
        @Override public Object execute(Object input, AgentContext context) {
            return Map.of("success", true, "rows", 2,
                    "files", List.of("a.txt", "b.txt"));
        }
    }

    private static final class RawJsonTool implements BaseTool {
        @Override public String name() { return "workspace_read"; }
        @Override public String description() { return "raw json"; }
        @Override public Object params() { return Map.of(); }
        @Override public Object execute(Object input, AgentContext context) {
            String json = "{\"path\":\"README.md\",\"content\":\"hello\",\"truncated\":false}";
            return ToolResultPayload.builder().success(true).status("success")
                    .toolResult(json).llmObservation(json)
                    .structuredOutput(Map.of("path", "README.md")).build();
        }
    }
}
