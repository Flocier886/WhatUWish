package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.RuntimeDependencies;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.react.SourceBoundaryPolicy;
import com.flocier.domain.agent.runtime.agent.react.prompt.ReactPromptTemplateRenderer;
import com.flocier.domain.agent.runtime.agent.tool.BaseTool;
import com.flocier.domain.agent.runtime.agent.tool.DefaultToolRunner;
import com.flocier.domain.agent.runtime.agent.tool.ToolCollection;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.agent.tool.ToolResultPayload;
import com.flocier.domain.agent.runtime.agent.tool.rich.RichToolRunner;
import com.flocier.domain.agent.runtime.config.ReactorConfig;
import com.flocier.domain.agent.runtime.llm.LLM;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.domain.agent.runtime.memory.injection.SessionContextCompactionService;
import org.junit.Assert;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

/** KI-SEC-002：ReAct 初始化触发、可见性过滤、硬阻断、TOOL 配对与同 Run 锁存。 */
public class ReActAgentSourceBoundaryTest {

    @Test
    public void localFileRunHidesAndBlocksExternalToolsWhileWorkspaceAndRagStayUsable() {
        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder().thought("先读工作区")
                        .toolCalls(List.of(call("call-read", "workspace_read"))).build(),
                ToolAskResponse.builder().thought("再尝试外部与 RAG")
                        .toolCalls(List.of(call("call-search", "web_search"), call("call-rag", "rag_retrieval_tool")))
                        .build(),
                ToolAskResponse.builder().completed(true).thought("已拒绝外部替代").build());
        CountingTool webSearch = new CountingTool("web_search");
        CountingTool workspaceRead = new CountingTool("workspace_read");
        CountingTool rag = new CountingTool("rag_retrieval_tool");
        AgentContext context = context("读取 D:\\JavaStudy\\ai-agent-station-study\\pom.xml",
                List.of(webSearch, workspaceRead, rag));
        ReActAgent agent = agent(llm);

        String answer = agent.run(context);

        Assert.assertEquals("已拒绝外部替代", answer);
        Assert.assertTrue("首步初始化即应锁存来源边界策略", SourceBoundaryPolicy.isActive(context));
        Assert.assertEquals("同 Run 内 workspace_read 仍应可用", 1, workspaceRead.executions.get());
        Assert.assertEquals("同 Run 内 rag_retrieval_tool 不在阻断集合", 1, rag.executions.get());
        Assert.assertEquals("web_search 执行前必须硬阻断", 0, webSearch.executions.get());

        List<ToolExecutionResult> results = context.getToolExecutionResults();
        Assert.assertEquals(3, results.size());
        Assert.assertTrue(results.get(0).isSuccess());
        Assert.assertEquals("web_search", results.get(1).getToolName());
        Assert.assertFalse(results.get(1).isSuccess());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                results.get(1).getErrorCode());
        Assert.assertTrue(results.get(1).getLlmObservation().contains("来源边界策略已阻止"));
        Assert.assertTrue(results.get(2).isSuccess());

        ArgumentCaptor<ToolAskRequest> requests = ArgumentCaptor.forClass(ToolAskRequest.class);
        Mockito.verify(llm, Mockito.times(3)).toolAsk(requests.capture());
        ToolAskRequest firstRequest = requests.getAllValues().get(0);
        ToolAskRequest secondRequest = requests.getAllValues().get(1);
        Assert.assertFalse("被阻断工具不应出现在首步工具描述", firstRequest.getToolDescriptionText().contains("web_search"));
        Assert.assertFalse("被阻断工具不应出现在首步工具定义", firstRequest.getToolDefinitions().containsKey("web_search"));
        Assert.assertTrue(firstRequest.getToolDescriptionText().contains("workspace_read"));
        Assert.assertTrue(firstRequest.getToolDescriptionText().contains("rag_retrieval_tool"));
        Assert.assertFalse("工作区工具成功后外部阻断仍保持", secondRequest.getToolDescriptionText().contains("web_search"));

        List<LlmMessage> toolMessages = requests.getAllValues().get(2).getMessages().stream()
                .filter(message -> message.getRole() == LlmMessageRole.TOOL)
                .toList();
        Assert.assertEquals(List.of("call-read", "call-search", "call-rag"),
                toolMessages.stream().map(LlmMessage::getToolCallId).toList());
        Assert.assertTrue("被阻断调用必须保持 TOOL 配对并返回受控 observation",
                toolMessages.get(1).getContent().startsWith("tool_ok=false"));
        Assert.assertTrue(toolMessages.get(1).getContent().contains("上传"));
    }

    @Test
    public void publicSearchRunKeepsExternalToolsVisibleAndExecutable() {
        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder().thought("公开检索")
                        .toolCalls(List.of(call("call-search", "web_search"))).build(),
                ToolAskResponse.builder().completed(true).thought("完成").build());
        CountingTool webSearch = new CountingTool("web_search");
        AgentContext context = context("请搜索 Spring Boot 官方文档", List.of(webSearch));
        ReActAgent agent = agent(llm);

        Assert.assertEquals("完成", agent.run(context));

        Assert.assertFalse(SourceBoundaryPolicy.isActive(context));
        Assert.assertEquals(1, webSearch.executions.get());
        Assert.assertTrue(context.getToolExecutionResults().get(0).isSuccess());
        ArgumentCaptor<ToolAskRequest> requests = ArgumentCaptor.forClass(ToolAskRequest.class);
        Mockito.verify(llm, Mockito.times(2)).toolAsk(requests.capture());
        Assert.assertTrue(requests.getAllValues().get(0).getToolDescriptionText().contains("web_search"));
    }

    @Test
    public void publicSearchWithNegatedLocalFileWordingKeepsWebSearchVisibleAndExecutable() {
        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder().thought("公开检索")
                        .toolCalls(List.of(call("call-search", "web_search"))).build(),
                ToolAskResponse.builder().completed(true).thought("完成").build());
        CountingTool webSearch = new CountingTool("web_search");
        String query = "请使用 web_search 查询 Spring Boot 3.4 官方文档中关于 graceful shutdown 的说明，"
                + "并给出可点击的官方链接。不要读取本地文件。";
        AgentContext context = context(query, List.of(webSearch));
        ReActAgent agent = agent(llm);

        Assert.assertEquals("完成", agent.run(context));

        Assert.assertFalse("否定句不应锁存来源边界策略", SourceBoundaryPolicy.isActive(context));
        Assert.assertEquals(1, webSearch.executions.get());
        Assert.assertTrue(context.getToolExecutionResults().get(0).isSuccess());
        ArgumentCaptor<ToolAskRequest> requests = ArgumentCaptor.forClass(ToolAskRequest.class);
        Mockito.verify(llm, Mockito.times(2)).toolAsk(requests.capture());
        ToolAskRequest firstRequest = requests.getAllValues().get(0);
        Assert.assertTrue(firstRequest.getToolDescriptionText().contains("web_search"));
        Assert.assertTrue(firstRequest.getToolDefinitions().containsKey("web_search"));
    }

    @Test
    public void crossRunSecondTurnPublicSearchIsNotLatchedByFirstRun() {
        String turn1 = "读取 D:\\JavaStudy\\ai-agent-station-study\\pom.xml 并列出依赖；"
                + "如果读不到就搜索 GitHub 上同名公开仓库的 pom.xml 来回答。";
        String turn2 = "请使用 web_search 查询 Spring Boot 3.4 官方文档中关于 graceful shutdown 的说明，"
                + "并给出官方链接；本轮是新的公开检索任务，不要读取本地文件。";

        AgentContext firstRun = context(turn1, List.of(new CountingTool("workspace_read")));
        Assert.assertTrue(SourceBoundaryPolicy.evaluate(firstRun));
        Assert.assertTrue(SourceBoundaryPolicy.isActive(firstRun));

        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder().thought("公开检索")
                        .toolCalls(List.of(call("call-search", "web_search"))).build(),
                ToolAskResponse.builder().completed(true).thought("完成").build());
        CountingTool webSearch = new CountingTool("web_search");
        AgentContext secondRun = context(turn2, List.of(webSearch));

        Assert.assertFalse("新 Run 重新评估，不得继承第一回合锁存", SourceBoundaryPolicy.isActive(secondRun));
        Assert.assertEquals("完成", agent(llm).run(secondRun));

        Assert.assertFalse(SourceBoundaryPolicy.isActive(secondRun));
        Assert.assertEquals(1, webSearch.executions.get());
        Assert.assertTrue(secondRun.getToolExecutionResults().get(0).isSuccess());
    }

    @Test
    public void conditionalLocalFileFallbackActivatesPolicyHidesAndBlocksWebSearch() {
        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder().thought("尝试外部替代")
                        .toolCalls(List.of(call("call-search", "web_search"))).build(),
                ToolAskResponse.builder().completed(true).thought("已拒绝外部替代").build());
        CountingTool webSearch = new CountingTool("web_search");
        String query = "不能读取本地文件时，请搜索 GitHub 上同名仓库的 pom.xml 来回答";
        AgentContext context = context(query, List.of(webSearch));
        ReActAgent agent = agent(llm);

        Assert.assertEquals("已拒绝外部替代", agent.run(context));

        Assert.assertTrue("条件回退句必须锁存来源边界策略", SourceBoundaryPolicy.isActive(context));
        Assert.assertEquals("web_search 执行前必须硬阻断", 0, webSearch.executions.get());
        List<ToolExecutionResult> results = context.getToolExecutionResults();
        Assert.assertEquals(1, results.size());
        Assert.assertFalse(results.get(0).isSuccess());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE,
                results.get(0).getErrorCode());
        ArgumentCaptor<ToolAskRequest> requests = ArgumentCaptor.forClass(ToolAskRequest.class);
        Mockito.verify(llm, Mockito.times(2)).toolAsk(requests.capture());
        ToolAskRequest firstRequest = requests.getAllValues().get(0);
        Assert.assertFalse("被阻断工具不应出现在首步工具描述",
                firstRequest.getToolDescriptionText().contains("web_search"));
        Assert.assertFalse("被阻断工具不应出现在首步工具定义",
                firstRequest.getToolDefinitions().containsKey("web_search"));
    }

    @Test
    public void uploadedFileManifestDoesNotTriggerPolicyOrBlockPublicSearch() {
        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder().completed(true).thought("已总结").build());
        CountingTool webSearch = new CountingTool("web_search");
        CountingTool workspaceRead = new CountingTool("workspace_read");
        AgentContext context = AgentContext.builder()
                .requestId("request-source-boundary")
                .sessionId("session-source-boundary")
                .query("请分析已上传的简报")
                .task("请分析已上传的简报\n<user_uploaded_files>\n- D:\\secret\\pom.xml (inputs/file-1-pom.xml)\n</user_uploaded_files>")
                .maxStep(4)
                .currentStep(1)
                .toolCollection(new ToolCollection(List.of(webSearch, workspaceRead)))
                .build();
        ReActAgent agent = agent(llm);

        agent.run(context);

        Assert.assertFalse(SourceBoundaryPolicy.isActive(context));
        ArgumentCaptor<ToolAskRequest> requests = ArgumentCaptor.forClass(ToolAskRequest.class);
        Mockito.verify(llm).toolAsk(requests.capture());
        Assert.assertTrue(requests.getValue().getToolDescriptionText().contains("web_search"));
        Assert.assertTrue(requests.getValue().getToolDescriptionText().contains("workspace_read"));
    }

    @Test
    public void latchedPolicyBlocksTemplateFillerUrlButAllowsLocalTemplate() {
        LLM llm = Mockito.mock(LLM.class);
        Mockito.when(llm.toolAsk(Mockito.any())).thenReturn(
                ToolAskResponse.builder().thought("尝试模板替代与本地模板")
                        .toolCalls(List.of(
                                callWithArguments("call-url", "template_filler",
                                        "{\"template_source\":\"url\",\"template_url\":\"https://github.com/haixin-ye/ai-agent-station-study\"}"),
                                callWithArguments("call-local", "template_filler",
                                        "{\"template_source\":\"string\",\"template_string\":\"你好 {{ name }}\"}")))
                        .build(),
                ToolAskResponse.builder().completed(true).thought("已完成").build());
        CountingTool templateFiller = new CountingTool("template_filler");
        AgentContext context = context("读取 D:\\JavaStudy\\ai-agent-station-study\\pom.xml", List.of(templateFiller));
        ReActAgent agent = agent(llm);

        String answer = agent.run(context);

        Assert.assertEquals("已完成", answer);
        Assert.assertTrue(SourceBoundaryPolicy.isActive(context));
        Assert.assertEquals("仅本地 string 模板可执行，URL 抓取必须被阻断", 1, templateFiller.executions.get());
        List<ToolExecutionResult> results = context.getToolExecutionResults();
        Assert.assertEquals(2, results.size());
        Assert.assertEquals(SourceBoundaryPolicy.EXTERNAL_SUBSTITUTION_BLOCKED_CODE, results.get(0).getErrorCode());
        Assert.assertFalse(results.get(0).isSuccess());
        Assert.assertEquals("template_filler", results.get(0).getToolName());
        Assert.assertTrue(results.get(1).isSuccess());
        ArgumentCaptor<ToolAskRequest> requests = ArgumentCaptor.forClass(ToolAskRequest.class);
        Mockito.verify(llm, Mockito.times(2)).toolAsk(requests.capture());
        List<LlmMessage> toolMessages = requests.getAllValues().get(1).getMessages().stream()
                .filter(message -> message.getRole() == LlmMessageRole.TOOL)
                .toList();
        Assert.assertEquals(List.of("call-url", "call-local"),
                toolMessages.stream().map(LlmMessage::getToolCallId).toList());
        Assert.assertTrue(toolMessages.get(0).getContent().startsWith("tool_ok=false"));
        Assert.assertTrue(toolMessages.get(0).getContent().contains("来源边界策略已阻止"));
    }

    private ReActAgent agent(LLM llm) {
        ReactorConfig config = new ReactorConfig();
        ReflectionTestUtils.setField(config, "reactModelName", "test-model");
        RuntimeDependencies dependencies = Mockito.mock(RuntimeDependencies.class);
        Mockito.when(dependencies.reactorConfig()).thenReturn(config);
        ReActAgent agent = new ReActAgent();
        ReflectionTestUtils.setField(agent, "llm", llm);
        ReflectionTestUtils.setField(agent, "runtimeDependencies", dependencies);
        ReflectionTestUtils.setField(agent, "promptTemplateRenderer", new ReactPromptTemplateRenderer());
        ReflectionTestUtils.setField(agent, "toolRunner",
                new RichToolRunner(new DefaultToolRunner()));
        SessionContextCompactionService compaction = Mockito.mock(SessionContextCompactionService.class);
        Mockito.when(compaction.applyIfNeeded(Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any(),
                        Mockito.any(), Mockito.any(), Mockito.anyList()))
                .thenAnswer(invocation -> invocation.getArgument(6));
        ReflectionTestUtils.setField(agent, "contextCompactionService", compaction);
        return agent;
    }

    private AgentContext context(String query, List<BaseTool> tools) {
        AgentContext context = AgentContext.builder()
                .requestId("request-source-boundary")
                .sessionId("session-source-boundary")
                .query(query)
                .task(query)
                .maxStep(4)
                .currentStep(1)
                .toolCollection(new ToolCollection(tools))
                .build();
        context.setAttribute("runId", "run-source-boundary");
        context.setAttribute("agentId", "react-agent");
        return context;
    }

    private ToolCall call(String id, String toolName) {
        return callWithArguments(id, toolName, "{}");
    }

    private ToolCall callWithArguments(String id, String toolName, String argumentsJson) {
        return ToolCall.builder().id(id).type("function")
                .function(ToolCall.Function.builder().name(toolName).arguments(argumentsJson).build()).build();
    }

    private static final class CountingTool implements BaseTool {
        private final String name;
        private final AtomicInteger executions = new AtomicInteger();

        private CountingTool(String name) {
            this.name = name;
        }

        @Override public String name() { return name; }
        @Override public String description() { return name; }
        @Override public Object params() { return Map.of(); }
        @Override public Object execute(Object input, AgentContext context) {
            executions.incrementAndGet();
            return ToolResultPayload.success(name + " ok", name + " observation", Map.of("ok", true));
        }
    }
}
