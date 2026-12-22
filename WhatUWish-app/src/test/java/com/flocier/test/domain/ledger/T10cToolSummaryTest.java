package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.model.execution.ExecutionToolInvocation;
import com.flocier.domain.agent.ledger.model.execution.ToolLlmAssociation;
import com.flocier.domain.agent.ledger.model.replay.ToolReplayEntry;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.ledger.service.replay.DefaultToolReplayProjector;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolInvokeRequest;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.ToolEventSummary;
import com.flocier.domain.agent.runtime.event.ToolResultPayload;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.Assert;
import org.junit.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/** T-10c：argumentsSummary/resultSummary 投影、脱敏、失败 null 与 live/ledger/replay 同值。 */
public class T10cToolSummaryTest {

    @Test
    public void resultSummariesCoverCoreToolsAndStayBounded() {
        assertResult("workspace_read", Map.of("path", "outputs/notes.md",
                "content", "a\nb", "nextLine", 0, "truncated", false), "读取 outputs/notes.md（2 行）");
        assertResult("workspace_read", Map.of("path", "outputs/notes.md", "unchanged", true),
                "文件未变化：outputs/notes.md");
        assertResult("workspace_list", Map.of("path", "outputs", "entries", List.of(Map.of())),
                "列出 outputs（1 项）");
        assertResult("workspace_glob", Map.of("files", List.of("outputs/a.md")), "找到 1 个文件");
        assertResult("workspace_grep", Map.of("matches", List.of(Map.of("path", "outputs/a.md", "line", 2))),
                "匹配 1 处：outputs/a.md:2");
        assertResult("workspace_grep", Map.of("matches", List.of()), "未找到匹配");
        assertResult("workspace_write", Map.of("path", "outputs/a.txt", "bytes", 5), "写入 outputs/a.txt（5 字节）");
        assertResult("workspace_edit", Map.of("path", "outputs/a.txt", "replacements", 1),
                "编辑 outputs/a.txt（1 处）");
        assertResult("workspace_register", Map.of("path", "outputs/a.txt"), "登记产物 outputs/a.txt");
        assertResult("web_search", Map.of("results", List.of(Map.of(), Map.of())), "找到 2 个来源");
        assertResult("web_fetch", Map.of("finalUrl", "https://example.com/page", "sourceContentChars", 1200),
                "抓取 example.com（1200 字符）");
        assertResult("deep_search_tool", Map.of("sourceCount", 6), "研究完成：6 个来源");
        assertResult("artifact_read", Map.of("returnedLength", 1200), "读取产物（1200 字符）");
        assertResult("report_tool", Map.of("outputType", "markdown"), "生成报告");

        Assert.assertNull("失败不得生成结果摘要", ToolEventSummary.result("workspace_read", "failed", false,
                Map.of("path", "outputs/a.md"), List.of()));
        Assert.assertNull("未知工具不得伪造摘要", ToolEventSummary.result("mystery_tool", "success", true,
                Map.of("path", "outputs/a.md"), List.of()));
        Assert.assertNull(ToolEventSummary.result("workspace_read", "cancelled", false,
                Map.of("path", "outputs/a.md"), List.of()));

        String summary = ToolEventSummary.result("workspace_read", "success", true,
                Map.of("path", "outputs/" + "very-long-name-".repeat(10) + ".md", "content", "a\nb"), List.of());
        Assert.assertNotNull(summary);
        Assert.assertTrue(summary.length() <= 80);
        Assert.assertFalse(summary.contains("\n"));
    }

    @Test
    public void argumentsSummaryIsCompactRedactedAndEmptyIsNull() {
        String payload = "{\"arguments\":{\"path\":\"outputs/notes.md\",\"start_line\":1}}";
        Assert.assertEquals("path=outputs/notes.md, start_line=1",
                ToolEventSummary.arguments("workspace_read", payload, null));
        Assert.assertEquals("Artifact 的内部读取定位参数不在运行展示中提供。",
                ToolEventSummary.arguments("artifact_read", payload, null));
        Assert.assertEquals("工具参数可能包含正文或本地定位信息，不在运行展示中提供。",
                ToolEventSummary.arguments("artifact_save", payload, null));
        Assert.assertNull(ToolEventSummary.arguments("workspace_list", "{\"arguments\":{}}", null));
        Assert.assertEquals("写入 outputs/a.txt", ToolEventSummary.arguments("workspace_write",
                "{\"arguments\":{\"path\":\"outputs/a.txt\",\"content\":\"SECRET BODY\"}}", null));
        Assert.assertEquals("执行 Python 代码", ToolEventSummary.arguments("code_execution",
                "{\"arguments\":{\"source\":\"print(1)\"}}", null));

        String sensitive = ToolEventSummary.arguments("workspace_read",
                "{\"arguments\":{\"path\":\"outputs/a.md\",\"storageKey\":\"v1/artifacts/x/content\","
                        + "\"artifactId\":\"123e4567-e89b-12d3-a456-426614174000\"}}", null);
        Assert.assertNotNull(sensitive);
        Assert.assertFalse(sensitive.contains("storageKey"));
        Assert.assertFalse(sensitive.contains("v1/artifacts"));
        Assert.assertFalse(sensitive.contains("123e4567-e89b-12d3-a456-426614174000"));
        Assert.assertTrue(sensitive.length() <= 80);
    }

    @Test
    public void argumentsSummaryRedactsBashCommandAndFetchUrlOrCredentials() {
        // D271：bash 命令正文与 URL 的 userinfo/路径/query 不进入运行展示，只保留安全摘要与长度。
        String bash = ToolEventSummary.arguments("bash",
                "{\"arguments\":{\"command\":\"curl -H 'Authorization: Bearer super-secret-token' https://example.com\"}}",
                null);
        Assert.assertNotNull(bash);
        Assert.assertTrue(bash, bash.startsWith("执行 shell 命令（"));
        Assert.assertTrue(bash, bash.endsWith(" 字符）"));
        Assert.assertFalse(bash, bash.contains("curl"));
        Assert.assertFalse(bash, bash.contains("secret"));
        Assert.assertFalse(bash, bash.contains("example.com"));

        String fetch = ToolEventSummary.arguments("web_fetch",
                "{\"arguments\":{\"url\":\"https://alice:pw@example.com/private/path?token=secret123#frag\"}}",
                null);
        Assert.assertEquals("抓取 example.com", fetch);

        String legacyFetch = ToolEventSummary.arguments("web_fetch",
                "{\"arguments\":{\"url\":\"https://example.com/a/b?token=abc\"}}", null);
        Assert.assertEquals("抓取 example.com", legacyFetch);
        Assert.assertNull(ToolEventSummary.arguments("bash", "{\"arguments\":{}}", null));
        Assert.assertEquals("执行 shell 命令", ToolEventSummary.arguments("bash",
                "{\"arguments\":{\"command\":\"   \"}}", null));

        String generic = ToolEventSummary.arguments("custom_tool",
                "{\"arguments\":{\"apiKey\":\"sk-live-secret\",\"prompt\":\""
                        + "x".repeat(60) + "\"}}", null);
        Assert.assertNotNull(generic);
        Assert.assertFalse(generic, generic.contains("sk-live-secret"));
        Assert.assertFalse(generic, generic.contains("x".repeat(24)));
        Assert.assertTrue(generic, generic.contains("[已脱敏]"));
        Assert.assertTrue(generic, generic.contains("…（"));
    }

    @Test
    public void missingStructuredFieldsDoNotFabricateZeroOrQuestionMark() {
        // D270：字段缺失时不编造 0 / ?；真实空列表与 0 仍如实展示。
        assertResult("workspace_list", Map.of("path", "outputs"), "列出 outputs");
        assertResult("workspace_list", Map.of("path", "outputs", "entries", List.of()), "列出 outputs（0 项）");
        assertResult("workspace_glob", Map.of(), "工作区查找完成");
        assertResult("workspace_glob", Map.of("files", List.of()), "找到 0 个文件");
        assertResult("workspace_write", Map.of("path", "outputs/a.txt"), "写入 outputs/a.txt");
        assertResult("workspace_write", Map.of("path", "outputs/a.txt", "bytes", 0), "写入 outputs/a.txt（0 字节）");
        assertResult("workspace_edit", Map.of("path", "outputs/a.txt"), "编辑 outputs/a.txt");
        assertResult("workspace_edit", Map.of("path", "outputs/a.txt", "replacements", 0), "编辑 outputs/a.txt（0 处）");
        assertResult("web_search", Map.of(), "网页搜索完成");
        assertResult("web_search", Map.of("results", List.of()), "找到 0 个来源");
        assertResult("deep_search_tool", Map.of(), "研究完成");
        assertResult("image_generation_tool", Map.of(), "生成图片");
        assertResult("list_ui_components", Map.of(), "列出 UI 组件");
        assertResult("emit_ui_patch", Map.of(), "更新交互画布");
        assertResult("skills_search", Map.of(), "查找技能完成");
        assertResult("artifact_read", Map.of(), "读取产物");
        assertResult("artifact_read", Map.of("fileName", "a.md"), "读取产物 a.md");
        Assert.assertNull("缺 matches 字段不伪造未找到",
                ToolEventSummary.result("workspace_grep", "success", true, Map.of(), List.of()));
        assertResult("workspace_grep", Map.of("matches", List.of()), "未找到匹配");

        for (String summary : List.of(
                ToolEventSummary.result("workspace_list", "success", true, Map.of("path", "outputs"), List.of()),
                ToolEventSummary.result("workspace_write", "success", true, Map.of("path", "outputs/a.txt"), List.of()),
                ToolEventSummary.result("artifact_read", "success", true, Map.of(), List.of()),
                ToolEventSummary.result("web_search", "success", true, Map.of(), List.of()))) {
            Assert.assertFalse("不得出现假问号数字: " + summary, summary.contains("?"));
        }
    }

    @Test
    public void liveLedgerAndReplayShareTheSameSummary() {
        LedgerRecordingService recording = new LedgerRecordingService(
                new InMemorySessionLedgerRepository(), new InMemoryRunLedgerRepository(),
                new InMemoryLlmInvocationLedgerRepository(), new InMemoryToolInvocationLedgerRepository(),
                new InMemoryArtifactLedgerRepository());
        AgentContext context = AgentContext.builder().sessionId("session-1").requestId("request-1")
                .traceId("trace-1").currentStep(1).build();
        context.setAttribute("runId", "run-1");
        ToolInvokeRequest request = ToolInvokeRequest.builder().toolName("workspace_read").toolCallId("call-1")
                .step(1).arguments(Map.of("path", "outputs/notes.md", "start_line", 1)).build();
        ToolExecutionResult result = ToolExecutionResult.builder()
                .toolName("workspace_read").toolCallId("call-1").sourceType("java")
                .success(true).status("success")
                .structuredOutput(Map.of("path", "outputs/notes.md", "content", "a\nb", "nextLine", 0))
                .llmObservation("outputs/notes.md（从第 1 行起）:\n1 | a\n2 | b")
                .startedAt(Instant.now()).finishedAt(Instant.now()).durationMs(5L).build();

        ToolInvocationLedgerEntity ledger = recording.recordToolCall(context, request, result);
        String persisted = String.valueOf(ledger.getExt().get("resultSummary"));
        RuntimeEventDraft draft = new RuntimeEventMapper().toolResult(ledger, result);
        ToolResultPayload live = (ToolResultPayload) draft.getPayload();
        ToolReplayEntry replay = new DefaultToolReplayProjector().project(
                ExecutionToolInvocation.builder().toolInvocation(ledger)
                        .association(ToolLlmAssociation.ORPHAN).artifacts(List.of()).build(), 1);

        Assert.assertEquals("读取 outputs/notes.md（2 行）", persisted);
        Assert.assertEquals(persisted, live.getResultSummary());
        Assert.assertEquals(persisted, replay.getResultSummary());
        Assert.assertEquals("path=outputs/notes.md, start_line=1", live.getArgumentsSummary());
        Assert.assertEquals(live.getArgumentsSummary(), replay.getArgumentsSummary());
        Assert.assertTrue(live.getResultSummary().length() <= 80);
    }

    @Test
    public void oldReplayWithoutExtSummaryIsNull() {
        ToolInvocationLedgerEntity legacy = ToolInvocationLedgerEntity.builder()
                .toolInvocationId("ti-legacy").toolCallId("call-legacy").runId("run-1")
                .sessionId("session-1").requestId("request-1").toolName("workspace_read")
                .status("SUCCEEDED").startedAt(Instant.now()).finishedAt(Instant.now())
                .requestPayloadJson("{\"arguments\":{\"path\":\"outputs/notes.md\"}}")
                .responsePayloadJson("{\"llmObservation\":\"legacy\"}")
                .ext(Map.of()).build();

        ToolReplayEntry replay = new DefaultToolReplayProjector().project(
                ExecutionToolInvocation.builder().toolInvocation(legacy)
                        .association(ToolLlmAssociation.ORPHAN).artifacts(List.of()).build(), 1);

        Assert.assertNull(replay.getResultSummary());
        Assert.assertEquals("path=outputs/notes.md", replay.getArgumentsSummary());
    }

    private void assertResult(String toolName, Map<String, Object> structured, String expected) {
        String summary = ToolEventSummary.result(toolName, "success", true, structured, List.of());
        Assert.assertEquals(expected, summary);
    }
}
