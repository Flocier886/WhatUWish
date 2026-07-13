package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.summary.SummaryAgent;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.llm.message.LlmMessageRole;
import org.junit.Assert;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit4.SpringRunner;

import java.util.List;
import java.util.UUID;

@RunWith(SpringRunner.class)
@SpringBootTest
@ActiveProfiles("dev")
public class ReActPythonToolFlowLiveTest {

    @Autowired
    private ReActAgent reActAgent;

    @Autowired
    private SummaryAgent summaryAgent;

    @Test
    public void shouldRunReactFlowAndCallPythonWorkspaceTools() {
        String sessionId = "react-python-tool-flow-" + UUID.randomUUID();
        String task = "请先使用 directory_list 查看 ai-agent-station-study-tools-python/app/tools 目录，再使用 file_search 搜索 artifact_save 的实现位置，"
                + "接着读取对应文件并整理一段中文摘要，然后使用 artifact_save 保存为 tool-summary.txt，最后通过 artifact_read 回读该产物并告诉我结果。";
        AgentContext context = AgentContext.builder()
                .requestId("react-python-tool-flow-request-10086")
                .sessionId(sessionId)
                .query(task)
                .task(task)
                .maxStep(6)
                .build();

        String reactResult = reActAgent.run(context);
        String finalSummary = summaryAgent.run(context);

        Assert.assertNotNull(reactResult);
        Assert.assertFalse(reactResult.isBlank());
        Assert.assertNotNull(finalSummary);
        Assert.assertFalse(finalSummary.isBlank());
        Assert.assertNotNull(context.getAttribute("runId"));

        Assert.assertNotNull(context.getToolExecutionResults());
        Assert.assertFalse(context.getToolExecutionResults().isEmpty());
        Assert.assertTrue(hasSuccessfulTool(context, "directory_list"));
        Assert.assertTrue(hasSuccessfulTool(context, "file_search"));
        Assert.assertTrue(hasSuccessfulSaveTool(context));

        Assert.assertTrue(context.getMemory().stream().anyMatch(message ->
                message.getRole() == LlmMessageRole.ASSISTANT
                        && message.getToolCalls() != null
                        && !message.getToolCalls().isEmpty()));
        Assert.assertTrue(context.getMemory().stream().anyMatch(message ->
                message.getRole() == LlmMessageRole.TOOL
                        && message.getToolCallId() != null
                        && !message.getToolCallId().isBlank()));

        List<String> trace = context.getAttribute(ReActAgent.REACT_TRACE_KEY);
        Assert.assertNotNull(trace);
        Assert.assertFalse(trace.isEmpty());
        Assert.assertNotNull(context.getAttribute(SummaryAgent.FINAL_SUMMARY_KEY));
        Assert.assertNotNull(context.getAttribute(ReActAgent.REACT_LAST_PROMPT_KEY));
    }

    @Test
    public void shouldRecoverAfterMissingFileReadAndFinishTask() {
        String sessionId = "react-python-tool-recovery-missing-file-" + UUID.randomUUID();
        String task = "请先读取 ai-agent-station-study-tools-python/README-not-exists.md。"
                + "如果读取失败，请根据工具返回的信息自行改用 directory_list 或 file_search 定位真实的 README.md，"
                + "然后读取真实 README，整理一段中文摘要，并保存为 recovery-summary.txt，最后告诉我保存结果。";
        AgentContext context = AgentContext.builder()
                .requestId("react-python-tool-recovery-missing-file-request-10086")
                .sessionId(sessionId)
                .query(task)
                .task(task)
                .maxStep(7)
                .build();

        String reactResult = reActAgent.run(context);
        String finalSummary = summaryAgent.run(context);

        Assert.assertNotNull(reactResult);
        Assert.assertFalse(reactResult.isBlank());
        Assert.assertNotNull(finalSummary);
        Assert.assertFalse(finalSummary.isBlank());

        ToolExecutionResult failedRead = findFirstTool(context, "file_read");
        Assert.assertNotNull(failedRead);
        Assert.assertFalse(failedRead.isSuccess());
        Assert.assertEquals("failed", failedRead.getStatus());
        Assert.assertTrue(failedRead.getLlmObservation().contains("directory_list"));
        Assert.assertTrue(failedRead.getLlmObservation().contains("file_search"));

        Assert.assertTrue(hasSuccessfulTool(context, "directory_list") || hasSuccessfulTool(context, "file_search"));
        Assert.assertTrue(hasSuccessfulSaveTool(context));
    }

    @Test
    public void shouldRecoverAfterEmptySearchResultAndContinueTask() {
        String sessionId = "react-python-tool-recovery-empty-search-" + UUID.randomUUID();
        String task = "请先在 ai-agent-station-study-tools-python/app/tools 目录下使用 file_search 搜索关键词 definitely_no_such_symbol_12345。"
                + "如果没有结果，请根据工具返回的信息改用 directory_list 或直接读取 README.md，"
                + "最后整理一段中文说明并保存为 empty-search-summary.txt。";
        AgentContext context = AgentContext.builder()
                .requestId("react-python-tool-recovery-empty-search-request-10086")
                .sessionId(sessionId)
                .query(task)
                .task(task)
                .maxStep(7)
                .build();

        String reactResult = reActAgent.run(context);
        String finalSummary = summaryAgent.run(context);

        Assert.assertNotNull(reactResult);
        Assert.assertFalse(reactResult.isBlank());
        Assert.assertNotNull(finalSummary);
        Assert.assertFalse(finalSummary.isBlank());

        ToolExecutionResult fileSearchResult = findFirstTool(context, "file_search");
        Assert.assertNotNull(fileSearchResult);
        Assert.assertTrue(fileSearchResult.isSuccess());
        Assert.assertEquals("partial_success", fileSearchResult.getStatus());
        Assert.assertTrue(fileSearchResult.getLlmObservation().contains("调整关键词")
                || fileSearchResult.getLlmObservation().contains("目录结构"));

        Assert.assertTrue(hasSuccessfulTool(context, "directory_list") || hasSuccessfulTool(context, "file_read"));
        Assert.assertTrue(hasSuccessfulSaveTool(context));
    }

    private boolean hasSuccessfulTool(AgentContext context, String toolName) {
        return context.getToolExecutionResults().stream()
                .anyMatch(item -> toolName.equals(item.getToolName()) && item.isSuccess() && "python".equals(item.getSourceType()));
    }

    /**
     * 保存目标允许通过语义等价的持久化工具完成，不强制写死为 artifact_save。
     */
    private boolean hasSuccessfulSaveTool(AgentContext context) {
        return context.getToolExecutionResults().stream()
                .anyMatch(item -> item.isSuccess()
                        && "python".equals(item.getSourceType())
                        && ("artifact_save".equals(item.getToolName()) || "file_write".equals(item.getToolName())));
    }

    private ToolExecutionResult findFirstTool(AgentContext context, String toolName) {
        return context.getToolExecutionResults().stream()
                .filter(item -> toolName.equals(item.getToolName()))
                .findFirst()
                .orElse(null);
    }
}
