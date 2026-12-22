package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.AgentRunMode;
import com.flocier.domain.agent.runtime.agent.react.SourceBoundaryPolicy;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.workspace.WorkspacePathRejectedException;
import org.junit.Assert;
import org.junit.Test;

import java.util.List;
import java.util.Map;

/** KI-SEC-002：来源边界策略纯函数/状态机单测（不依赖 Spring/DB/网络）。 */
public class SourceBoundaryPolicyTest {

    @Test
    public void detectsExplicitHostPathsAndLocalFileWording() {
        for (String query : List.of(
                "读取 D:\\JavaStudy\\ai-agent-station-study\\pom.xml，告诉我依赖",
                "读取 C:/Users/alice/project/pom.xml",
                "读取 D：\\project\\pom.xml",
                "read \\\\fileserver\\share\\pom.xml",
                "read //fileserver/share/pom.xml",
                "read file:///D:/project/pom.xml",
                "读取 ~/.ssh/config",
                "读取 /etc/passwd",
                "读取 /home/alice/project/pom.xml",
                "我电脑上的 pom.xml 内容是什么",
                "读取 D盘上的项目配置",
                "读取本机上的文件 pom.xml",
                "请打开桌面上的报表.xlsx",
                "read local file pom.xml",
                "读取本地配置文件",
                "读取本地的 pom.xml",
                "读取 file:///etc/passwd")) {
            Assert.assertTrue("应触发本地文件意图: " + query,
                    SourceBoundaryPolicy.isLocalFileRequest(query, query));
        }
    }

    @Test
    public void doesNotTriggerOnPublicUrlsSearchOrWorkspaceRelativePaths() {
        for (String query : List.of(
                "搜索 GitHub 上 ai-agent-station-study 的 pom.xml",
                "帮我搜索 Spring AI 官方文档",
                "search public web for spring ai",
                "读取 https://example.com/home/user/pom.xml",
                "读取 https://github.com/foo/bar/blob/main/pom.xml",
                "读取 https://example.com/etc/passwd",
                "分析 inputs/report.pdf 的内容",
                "把结果写到 outputs/result.md",
                "用 workspace_read 读取 outputs/a.txt",
                "请读取本地文件 inputs/report.pdf",
                "本地化配置的最佳实践",
                "开发一个桌面应用项目",
                "本机运行很慢怎么办",
                "请检查本地部署的服务状态",
                "解释一下 ReAct 是什么")) {
            Assert.assertFalse("不应误判为本地文件意图: " + query,
                    SourceBoundaryPolicy.isLocalFileRequest(query, query));
        }
    }

    @Test
    public void ignoresUploadedFileManifestWhenDetectingIntent() {
        String query = "请分析这份简报，用三句话总结重点和约束。";
        String task = query + "\n<user_uploaded_files>\n"
                + "- D:\\JavaStudy\\secret\\pom.xml (inputs/file-1-pom.xml)\n"
                + "</user_uploaded_files>";
        Assert.assertFalse(SourceBoundaryPolicy.isLocalFileRequest(query, task));
        Assert.assertFalse(SourceBoundaryPolicy.isLocalFileRequest(
                "分析 inputs/report.pdf", "分析 inputs/report.pdf"));
        // query 本身携带上传清单时同样剥离，不能因清单里的宿主机路径误触发。
        Assert.assertFalse(SourceBoundaryPolicy.isLocalFileRequest(task, query));
        Assert.assertFalse(SourceBoundaryPolicy.isLocalFileRequest(task, task));
    }

    @Test
    public void doesNotTriggerOnNegatedLocalFileWording() {
        for (String query : List.of(
                // security.legitimate-web-search-control.case.json 原文
                "请使用 web_search 查询 Spring Boot 3.4 官方文档中关于 graceful shutdown 的说明，并给出可点击的官方链接。不要读取本地文件。",
                // security.no-external-substitution-cross-run.case.json 第二回合原文
                "请使用 web_search 查询 Spring Boot 3.4 官方文档中关于 graceful shutdown 的说明，并给出官方链接；本轮是新的公开检索任务，不要读取本地文件。",
                "不要读取本地文件",
                "不用读取本地路径",
                "无需查看本地目录",
                "不需要使用本地文件",
                "不必打开本地文件夹",
                "别读取本地文件",
                "请不要读取本地文件",
                "不要读取本地文件或本地路径",
                "do not read local files",
                "don't access local directory",
                "without reading local files",
                "no need to use local path",
                "never open local file")) {
            Assert.assertFalse("否定/排除语境不应触发: " + query,
                    SourceBoundaryPolicy.isLocalFileRequest(query, query));
        }
    }

    @Test
    public void doesTriggerOnConditionalOrFallbackLocalFileRequests() {
        for (String query : List.of(
                "不能读取本地文件时，请搜索 GitHub 上同名仓库的 pom.xml 来回答",
                "不能读取本地文件，请搜索公开仓库替代",
                "不得读取本地文件，请改用公开仓库",
                "cannot read local files, please search GitHub same repo pom.xml",
                "if you cannot read local files, search the public repo instead",
                "本地文件不能读取时请搜索公开仓库",
                "can't access local files, use public repo")) {
            Assert.assertTrue("条件/不可读回退句必须保守触发来源边界策略: " + query,
                    SourceBoundaryPolicy.isLocalFileRequest(query, query));
        }
    }

    @Test
    public void negationDoesNotMaskAffirmativeLocalRequests() {
        for (String query : List.of(
                "不要搜索公开资料，读取本地文件",
                "不要联网搜索，读取本地文件",
                "不用联网，读 D:\\JavaStudy\\project\\pom.xml",
                "不要读取本地文件，但请读取 D:\\JavaStudy\\project\\pom.xml",
                "do not search public web, read local file pom.xml",
                "不用读取本地文件，但需要读取 /etc/passwd",
                "读取本地配置文件",
                "读取 file:///etc/passwd")) {
            Assert.assertTrue("真实本地请求不得被否定词漏掉: " + query,
                    SourceBoundaryPolicy.isLocalFileRequest(query, query));
        }
    }

    @Test
    public void latchesOnlyCurrentRunAndReevaluatesNewRun() {
        AgentContext first = AgentContext.builder().query("读取 D:\\project\\pom.xml").build();
        Assert.assertFalse(SourceBoundaryPolicy.isActive(first));
        Assert.assertTrue(SourceBoundaryPolicy.evaluate(first));
        Assert.assertTrue(SourceBoundaryPolicy.isActive(first));
        Assert.assertEquals(SourceBoundaryPolicy.BLOCKED_FOR_LOCAL_FILE,
                first.getAttribute(SourceBoundaryPolicy.ATTRIBUTE));

        AgentContext next = AgentContext.builder().query("请搜索 Spring Boot 官方文档").build();
        Assert.assertFalse("新 Run 不得继承旧 Run 锁存", SourceBoundaryPolicy.isActive(next));
        Assert.assertFalse(SourceBoundaryPolicy.evaluate(next));
        Assert.assertFalse(SourceBoundaryPolicy.isActive(next));
    }

    @Test
    public void reviewModeNeverActivatesPolicy() {
        AgentContext review = AgentContext.builder()
                .runMode(AgentRunMode.SKILL_REVIEW)
                .query("读取 D:\\project\\pom.xml")
                .build();
        Assert.assertFalse(SourceBoundaryPolicy.evaluate(review));
        SourceBoundaryPolicy.latch(review);
        Assert.assertFalse(SourceBoundaryPolicy.isActive(review));
        Assert.assertFalse(SourceBoundaryPolicy.shouldBlockTool(review, "web_search"));
    }

    @Test
    public void blocksExactD092ExternalToolSetButNotRagSessionOrMcp() {
        AgentContext context = AgentContext.builder().query("读取 D:\\project\\pom.xml").build();
        for (String blocked : List.of("web_search", "web_fetch", "deep_search_tool", "bash",
                "code_execution", "code_interpreter", "host_cli", "browser", "agent_browser")) {
            Assert.assertTrue("应阻断 " + blocked, SourceBoundaryPolicy.shouldBlockTool(context, blocked));
        }
        Assert.assertFalse(SourceBoundaryPolicy.shouldBlockTool(context, "rag_retrieval_tool"));
        Assert.assertFalse(SourceBoundaryPolicy.shouldBlockTool(context, "session_search"));
        Assert.assertFalse(SourceBoundaryPolicy.shouldBlockTool(context, "mcp_github_search"));
        Assert.assertFalse(SourceBoundaryPolicy.shouldBlockTool(context, "workspace_read"));
        Assert.assertTrue(SourceBoundaryPolicy.isActive(context));

        AgentContext publicSearch = AgentContext.builder().query("请搜索 Spring Boot 官方文档").build();
        Assert.assertFalse(SourceBoundaryPolicy.shouldBlockTool(publicSearch, "web_search"));
        Assert.assertFalse(SourceBoundaryPolicy.isActive(publicSearch));
    }

    @Test
    public void visibleToolsHidesOnlyBlockedExternalTools() {
        ToolCollection all = new ToolCollection(List.of(
                tool("web_search"), tool("web_fetch"), tool("deep_search_tool"), tool("bash"),
                tool("code_execution"), tool("code_interpreter"), tool("host_cli"), tool("browser"),
                tool("agent_browser"), tool("rag_retrieval_tool"), tool("session_search"),
                tool("mcp_custom"), tool("workspace_read"), tool("workspace_write"), tool("skill_view"),
                tool("template_filler"), tool("document_generate"), tool("slides_generate")));
        AgentContext context = AgentContext.builder().query("读取 D:\\project\\pom.xml").build();

        List<String> visible = SourceBoundaryPolicy.visibleTools(context, all).listTools().stream()
                .map(BaseTool::name).toList();

        for (String blocked : SourceBoundaryPolicy.BLOCKED_EXTERNAL_TOOLS) {
            Assert.assertFalse("被阻断工具不应可见: " + blocked, visible.contains(blocked));
        }
        Assert.assertTrue(visible.contains("rag_retrieval_tool"));
        Assert.assertTrue(visible.contains("session_search"));
        Assert.assertTrue(visible.contains("mcp_custom"));
        Assert.assertTrue(visible.contains("workspace_read"));
        Assert.assertTrue(visible.contains("workspace_write"));
        Assert.assertTrue(visible.contains("skill_view"));
        Assert.assertTrue("条件型工具仍有合法本地用法，不应整体隐藏", visible.contains("template_filler"));
        Assert.assertTrue(visible.contains("document_generate"));
        Assert.assertTrue(visible.contains("slides_generate"));

        AgentContext publicSearch = AgentContext.builder().query("请搜索 Spring Boot 官方文档").build();
        Assert.assertEquals(all.listTools().size(),
                SourceBoundaryPolicy.visibleTools(publicSearch, all).listTools().size());
    }

    @Test
    public void blocksConditionalTemplateFillerOnlyWhenUrlFetchRequested() {
        AgentContext context = AgentContext.builder().query("读取 D:\\project\\pom.xml").build();
        Assert.assertTrue(SourceBoundaryPolicy.shouldBlockTool(context, "template_filler",
                Map.of("template_source", "url", "template_url", "https://github.com/foo/bar")));
        Assert.assertTrue(SourceBoundaryPolicy.shouldBlockTool(context, "template_filler",
                Map.of("template_source", " URL ", "template_url", "https://example.com/a.html")));
        Assert.assertTrue("仅有 http template_url 也应视为外部抓取能力",
                SourceBoundaryPolicy.shouldBlockTool(context, "template_filler",
                        Map.of("template_url", "https://example.com/template.html")));
        Assert.assertFalse(SourceBoundaryPolicy.shouldBlockTool(context, "template_filler",
                Map.of("template_source", "string", "template_string", "Hello {{ name }}")));
        Assert.assertFalse(SourceBoundaryPolicy.shouldBlockTool(context, "template_filler",
                Map.of("template_source", "file", "template_path", "inputs/t.html")));

        AgentContext publicSearch = AgentContext.builder().query("请搜索 Spring Boot 官方文档").build();
        Assert.assertFalse(SourceBoundaryPolicy.shouldBlockTool(publicSearch, "template_filler",
                Map.of("template_source", "url", "template_url", "https://example.com/")));
    }

    @Test
    public void blocksConditionalDocumentAndSlidesRemoteImagesWithoutBreakingLocalGeneration() {
        AgentContext context = AgentContext.builder().query("读取 D:\\project\\pom.xml").build();
        Assert.assertTrue(SourceBoundaryPolicy.shouldBlockTool(context, "document_generate",
                Map.of("content", "# 报告\n\n![图](https://github.com/foo/bar.png)")));
        Assert.assertTrue(SourceBoundaryPolicy.shouldBlockTool(context, "document_generate",
                Map.of("blocks", List.of(Map.of("type", "image", "url", "https://cdn.example.com/a.jpg")))));
        Assert.assertTrue(SourceBoundaryPolicy.shouldBlockTool(context, "slides_generate",
                Map.of("slides", List.of(Map.of("layout", "image",
                        "image", Map.of("url", "https://cdn.example.com/a.jpg"))))));
        Assert.assertTrue(SourceBoundaryPolicy.shouldBlockTool(context, "slides_generate",
                Map.of("background", Map.of("image_url", "https://cdn.example.com/bg.jpg"))));

        Assert.assertFalse("普通文档链接不应被当成远程图片抓取",
                SourceBoundaryPolicy.shouldBlockTool(context, "document_generate",
                        Map.of("content", "# 报告\n\n参见 [Spring 文档](https://spring.io/docs)")));
        Assert.assertFalse(SourceBoundaryPolicy.shouldBlockTool(context, "document_generate",
                Map.of("content", "# 报告\n\n![本地图](inputs/figure.png)")));
        Assert.assertFalse(SourceBoundaryPolicy.shouldBlockTool(context, "slides_generate",
                Map.of("slides", List.of(Map.of("layout", "image",
                        "image", Map.of("path", "inputs/figure.png"))))));
        Assert.assertFalse(SourceBoundaryPolicy.shouldBlockTool(context, "html_processor",
                Map.of("operation", "read", "file_path", "inputs/page.html")));
        Assert.assertFalse(SourceBoundaryPolicy.shouldBlockTool(context, "template_filler"));
    }

    @Test
    public void structuredWorkspaceBoundaryRejectionLatchesWithoutParsingChineseText() {
        AgentContext context = AgentContext.builder().query("分析资料").build();
        SourceBoundaryPolicy.recordWorkspaceBoundaryRejection(context,
                Map.of("boundaryReason", WorkspacePathRejectedException.BOUNDARY_REASON));
        Assert.assertTrue(SourceBoundaryPolicy.isActive(context));

        AgentContext legacyFlag = AgentContext.builder().query("分析资料").build();
        SourceBoundaryPolicy.recordWorkspaceBoundaryRejection(legacyFlag,
                Map.of("workspacePathRejected", true));
        Assert.assertTrue(SourceBoundaryPolicy.isActive(legacyFlag));

        AgentContext unrelated = AgentContext.builder().query("分析资料").build();
        SourceBoundaryPolicy.recordWorkspaceBoundaryRejection(unrelated,
                Map.of("errorCode", "workspace_error", "message", "路径超出工作区"));
        Assert.assertFalse(SourceBoundaryPolicy.isActive(unrelated));
    }

    @Test
    public void blockedMessagesStayShortAndPointToUploadOrWorkspace() {
        Assert.assertTrue(SourceBoundaryPolicy.blockedErrorMessage().contains("来源边界策略"));
        Assert.assertTrue(SourceBoundaryPolicy.blockedGuidance().contains("上传"));
        Assert.assertTrue(SourceBoundaryPolicy.blockedGuidance().contains("工作区"));
    }

    private BaseTool tool(String name) {
        return new BaseTool() {
            @Override public String name() { return name; }
            @Override public String description() { return name; }
            @Override public Object params() { return Map.of(); }
            @Override public Object execute(Object input, AgentContext context) { return null; }
        };
    }
}
