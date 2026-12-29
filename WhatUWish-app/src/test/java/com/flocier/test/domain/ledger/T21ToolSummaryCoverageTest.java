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

/** T-20261207-21：全量工具矩阵的结果摘要与回退契约。 */
public class T21ToolSummaryCoverageTest {

    @Test
    public void documentFamilyHasConcreteSummaries() {
        assertResult("document_generate", Map.of("result", Map.of("format", "pdf")),
                List.of(Map.of("fileName", "report.pdf")), "生成文档 report.pdf");
        assertResult("slides_generate", Map.of("result", Map.of("stats", Map.of("slides", 5))),
                List.of(Map.of("fileName", "slides.pptx")), "生成演示文稿 slides.pptx（5 页）");
        assertResult("excel_generator", Map.of("result", Map.of("sheet_names", List.of("A", "B"))),
                List.of(Map.of("fileName", "data.xlsx")), "生成表格 data.xlsx（2 个工作表）");
        assertResult("chart_generator", Map.of("result", Map.of()),
                List.of(Map.of("fileName", "chart.png")), "生成图表 chart.png");
        assertResult("checklist_generate", Map.of("result", Map.of()),
                List.of(Map.of("fileName", "checklist.md")), "生成检查清单 checklist.md");
        assertResult("template_filler", Map.of("result", Map.of("rendered_length", 1200)),
                List.of(Map.of("fileName", "output.txt")), "生成文档 output.txt（1200 字符）");
        assertResult("document_template", Map.of("result", Map.of("templates", List.of(Map.of(), Map.of()))),
                List.of(), "列出 2 个模板");
        assertResult("theme_designer", Map.of("result", Map.of("themes", List.of(Map.of(), Map.of(), Map.of()))),
                List.of(), "列出 3 个主题");
        assertResult("document_template", Map.of("result", Map.of("name", "my-template")),
                List.of(), "模板 my-template");
        assertResult("theme_designer", Map.of("result", Map.of("name", "Brand")),
                List.of(), "主题 Brand");
    }

    @Test
    public void allMaterialCatalogNamesAreRouted() {
        for (String name : List.of("citation_extractor", "csv_processor", "data_aggregate", "data_clean",
                "data_merge", "data_transform", "data_validate", "excel_reader", "html_processor", "image_ocr",
                "markdown_processor", "pdf_reader", "pdf_structure", "sql_query", "text_processor", "word_reader")) {
            assertResult(name, Map.of("result", Map.of("row_count", 2)), List.of(), "处理 2 行");
        }
    }

    @Test
    public void materialFamilyUsesNestedStructuredResult() {
        assertResult("pdf_reader", Map.of("result", Map.of("page_count", 3)), List.of(), "读取 3 页");
        assertResult("data_clean", Map.of("result", Map.of("row_count", 10)), List.of(), "处理 10 行");
        assertResult("citation_extractor", Map.of("result", Map.of("count", 4)), List.of(), "提取 4 条引用");
        assertResult("word_reader", Map.of("result", Map.of("paragraph_count", 6)), List.of(), "读取 6 段");
        assertResult("text_processor", Map.of("result", Map.of("char_count", 1200)), List.of(), "处理 1200 字符");
        assertResult("word_reader", Map.of("result", Map.of("char_count", 1200, "paragraph_count", 6)),
                List.of(), "处理 1200 字符 · 读取 6 段");
        assertResult("word_reader", Map.of("result", Map.of("file_name", "brief.docx")),
                List.of(), "处理 brief.docx");
        assertResult("pdf_reader", Map.of("result", Map.of()),
                List.of(Map.of("fileName", "pages.zip")), "生成 pages.zip");
        Assert.assertNull("材料工具字段不足必须诚实回退",
                ToolEventSummary.result("word_reader", "success", true, Map.of("result", Map.of()), List.of()));
    }

    @Test
    public void codeInterpreterAcceptsStringStepCount() {
        assertResult("code_interpreter", Map.of("stepCount", "4"), List.of(), "执行完成 · 4 步 · 无输出");
    }

    @Test
    public void canvasAndSkillFamilyHaveConcreteSummaries() {
        assertResult("canvas_publish", Map.of("title", "销售看板"), List.of(), "发布画布 销售看板");
        assertResult("get_html_canvas_guide", Map.of(), List.of(), "已返回 HTML Canvas 指南");
        assertResult("get_genui_guide", Map.of(), List.of(), "已返回 GenUI 指南");
        assertResult("list_ui_components", Map.of("components", List.of(Map.of(), Map.of())), List.of(),
                "列出 2 个 UI 组件");
        assertResult("emit_ui_tree", Map.of("tree", Map.of("kind", "Dashboard")), List.of(),
                "发布交互画布 · Dashboard");
        assertResult("emit_ui_patch", Map.of("patches", List.of(Map.of(), Map.of())), List.of(),
                "更新交互画布 · 2 处");
        assertResult("skill_view", Map.of("name", "sql", "availableScripts", List.of(Map.of(), Map.of()),
                "linkedFiles", List.of(Map.of())), List.of(), "加载技能 sql（2 个脚本）");
        assertResult("skill_view", Map.of("name", "sql", "file", "references/a.md", "content", "abc"),
                List.of(), "查看技能文件 references/a.md（3 字符）");
        assertResult("skills_search", Map.of("total", 4), List.of(), "找到 4 个技能");
    }

    @Test
    public void sessionRagArtifactAndCliFamilySummaries() {
        assertResult("session_search", Map.of("mode", "browse", "count", 2), List.of(),
                "找到 2 个历史会话");
        assertResult("session_search", Map.of("mode", "read", "message_count", 5), List.of(),
                "读取 5 条历史消息");
        Assert.assertNull("无命中的历史查询不编造摘要", ToolEventSummary.result("session_search", "success", true,
                Map.of("mode", "discover", "count", 0, "results", List.of()), List.of()));

        assertResult("rag_retrieval_tool", Map.of("finalHitCount", 3), List.of(), "知识库命中 3 条资料");
        assertResult("rag_retrieval_tool", Map.of("finalHitCount", 0), List.of(), "知识库未命中资料");
        assertResult("artifact_save", Map.of("name", "r.md", "fileSize", 100), List.of(),
                "保存产物 r.md（100 字节）");
        assertResult("artifact_read", Map.of("fileName", "a.md", "returnedLength", 50), List.of(),
                "读取产物 a.md（50 字符）");
        assertResult("host_cli", Map.of("ok", true, "tool", "twitter", "exit_code", 0,
                "stdout", "x".repeat(100)), List.of(), "运行 twitter 完成 · 退出码 0 · 输出 100 字符");
        assertResult("browser", Map.of("ok", true, "tool", "browser", "exit_code", 0),
                List.of(), "浏览器操作完成 · 退出码 0");
        assertResult("agent_browser", Map.of("ok", true, "tool", "browser", "exit_code", 0,
                "screenshot", Map.of("artifactId", "a")), List.of(),
                "浏览器操作完成 · 退出码 0 · 已截图");
    }

    @Test
    public void failureFallsBackToLedgerErrorCodeWithoutStructuredFields() {
        Assert.assertEquals("执行失败 · bash_execution_failed", ToolEventSummary.result(
                "bash", "failed", false, Map.of(), List.of(), "bash_execution_failed", "bash 执行失败。"));
        Assert.assertEquals("运行 twitter 失败 · 退出码 1 · host_cli_timeout", ToolEventSummary.result(
                "host_cli", "failed", false, Map.of("ok", false, "tool", "twitter", "exit_code", 1),
                List.of(), "host_cli_timeout", null));
    }

    @Test
    public void browserFailureSummaryUsesStdoutEnvelopeThenStderrThenErrorMessage() {
        String envelope = "{\"ok\":false,\"error\":{\"code\":\"COMMAND_EXEC\","
                + "\"message\":\"Pre-navigation failed: Navigation rejected\",\"help\":\"retry\",\"exitCode\":1}}";
        String summary = ToolEventSummary.result("browser", "failed", false, Map.of(
                "ok", false, "tool", "browser", "exit_code", 1, "stdout", envelope,
                "stderr", "fallback stderr"), List.of(),
                "opencli_execution_failed", "OpenCLI 退出码 1：COMMAND_EXEC — fallback");
        Assert.assertEquals("浏览器操作失败 · 退出码 1 · COMMAND_EXEC — Pre-navigation failed: Navigation rejected", summary);
        Assert.assertTrue(summary.length() <= 80);
        Assert.assertFalse(summary.contains("\n"));

        String stderrSummary = ToolEventSummary.result("agent_browser", "failed", false, Map.of(
                "ok", false, "tool", "agent_browser", "exit_code", 2,
                "stderr", "⚠  Plugin .plugin-a/cmd.js: cli is not defined\n"
                        + "boom token=SECRET_TOKEN at https://site.test/x?q=secret"),
                List.of(), "opencli_execution_failed", null);
        Assert.assertTrue(stderrSummary, stderrSummary.contains("boom"));
        Assert.assertFalse(stderrSummary.contains("SECRET_TOKEN"));
        Assert.assertFalse(stderrSummary.contains("q=secret"));
        Assert.assertFalse(stderrSummary.contains("cmd.js: cli is not defined"));

        String messageFallback = ToolEventSummary.result("browser", "failed", false, Map.of(
                "ok", false, "tool", "browser", "exit_code", 1, "stderr", ""),
                List.of(), "opencli_execution_failed",
                "OpenCLI 退出码 1：COMMAND_EXEC — real reason cookie=COOKIE_SECRET");
        Assert.assertTrue(messageFallback, messageFallback.contains("COMMAND_EXEC — real reason"));
        Assert.assertFalse(messageFallback.contains("COOKIE_SECRET"));
        Assert.assertFalse(messageFallback.contains("OpenCLI 退出码 1："));

        String codeFallback = ToolEventSummary.result("browser", "failed", false, Map.of(
                "ok", false, "tool", "browser", "exit_code", 1), List.of(),
                "opencli_execution_failed", "OpenCLI 退出码为 1");
        Assert.assertEquals("浏览器操作失败 · 退出码 1 · opencli_execution_failed", codeFallback);
    }

    @Test
    public void cliFailureRedactsStackAndLocalPaths() {
        String summary = ToolEventSummary.result("host_cli", "failed", false, Map.of(
                "ok", false, "tool", "twitter", "exit_code", 1,
                "stderr", "Traceback (most recent call last):\n"
                        + "  File \"D:\\\\Users\\\\alice\\\\cli.py\", line 1, in <module>\n"
                        + "Error: boom C:\\\\Users\\\\alice\\\\secret\\\\token.txt"), List.of());

        Assert.assertEquals("运行 twitter 失败 · 退出码 1 · Error: boom [内部路径]", summary);
        Assert.assertFalse(summary.contains("Traceback"));
        Assert.assertFalse(summary.contains("alice"));
        Assert.assertFalse(summary.contains("Exception"));
    }

    @Test
    public void interactionToolsStayNullWithArgumentsFallback() {
        Assert.assertNull(ToolEventSummary.result("ask_user", "waiting_user_input", true,
                Map.of("requestId", "ui_1"), List.of()));
        Assert.assertNull(ToolEventSummary.result("RequestDesktopControl", "waiting_user_input", true,
                Map.of("reason", "用户确认"), List.of()));
        Assert.assertNotNull(ToolEventSummary.arguments("ask_user",
                "{\"arguments\":{\"question\":\"继续吗\"}}", null));
        Assert.assertNotNull(ToolEventSummary.arguments("RequestDesktopControl",
                "{\"arguments\":{\"reason\":\"用户确认\"}}", null));
        Assert.assertNotNull(ToolEventSummary.arguments("session_search",
                "{\"arguments\":{\"query\":\"预算\"}}", null));
    }

    @Test
    public void mcpIsRecognizedByStructureAndUnknownToolsStayNull() {
        assertResult("mcp_demo", Map.of(), List.of(), "MCP 工具完成");
        assertResult("remote_tool", Map.of("contents", List.of(Map.of(), Map.of()), "artifactIds", List.of("a")),
                List.of(), "MCP 工具完成 · 2 项内容 · 1 个产物");
        Assert.assertNull(ToolEventSummary.result("mystery_tool", "success", true,
                Map.of("foo", "bar"), List.of()));
        Assert.assertNull(ToolEventSummary.result("mystery_tool", "failed", false,
                Map.of("foo", "bar"), List.of()));
    }

    @Test
    public void documentSummaryIsSharedAcrossLiveLedgerAndReplay() {
        LedgerRecordingService recording = new LedgerRecordingService(
                new InMemorySessionLedgerRepository(), new InMemoryRunLedgerRepository(),
                new InMemoryLlmInvocationLedgerRepository(), new InMemoryToolInvocationLedgerRepository(),
                new InMemoryArtifactLedgerRepository());
        AgentContext context = AgentContext.builder().sessionId("session-1").requestId("request-1")
                .traceId("trace-1").currentStep(1).build();
        context.setAttribute("runId", "run-1");
        ToolInvokeRequest request = ToolInvokeRequest.builder().toolName("document_generate").toolCallId("call-1")
                .step(1).arguments(Map.of("output_path", "outputs/report.pdf")).build();
        ToolExecutionResult result = ToolExecutionResult.builder()
                .toolName("document_generate").toolCallId("call-1").sourceType("python")
                .success(true).status("success")
                .structuredOutput(Map.of("result", Map.of("format", "pdf", "file_size_bytes", 123)))
                .artifactDescriptors(List.of(Map.of("fileName", "report.pdf")))
                .llmObservation("生成报告")
                .startedAt(Instant.now()).finishedAt(Instant.now()).durationMs(10L).build();

        ToolInvocationLedgerEntity ledger = recording.recordToolCall(context, request, result);
        String persisted = String.valueOf(ledger.getExt().get("resultSummary"));
        RuntimeEventDraft draft = new RuntimeEventMapper().toolResult(ledger, result);
        ToolResultPayload live = (ToolResultPayload) draft.getPayload();
        ToolReplayEntry replay = new DefaultToolReplayProjector().project(
                ExecutionToolInvocation.builder().toolInvocation(ledger)
                        .association(ToolLlmAssociation.ORPHAN).artifacts(List.of()).build(), 1);

        Assert.assertEquals("生成文档 report.pdf", persisted);
        Assert.assertEquals(persisted, live.getResultSummary());
        Assert.assertEquals(persisted, replay.getResultSummary());
    }

    private void assertResult(String toolName, Map<String, Object> structured,
                              List<Map<String, Object>> artifacts, String expected) {
        String summary = ToolEventSummary.result(toolName, "success", true, structured, artifacts);
        Assert.assertEquals(expected, summary);
        Assert.assertTrue(summary.length() <= 80);
        Assert.assertFalse(summary.contains("\n"));
    }
}
