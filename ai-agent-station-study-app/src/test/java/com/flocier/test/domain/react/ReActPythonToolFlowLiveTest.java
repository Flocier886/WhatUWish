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
        AgentContext context = AgentContext.builder()
                .requestId("react-python-tool-flow-request-1")
                .sessionId(sessionId)
                .query("请先使用 directory_list 查看 ai-agent-station-study-tools-python/app/tools 目录，再使用 file_search 搜索 artifact_save 的实现位置，接着读取对应文件并整理一段中文摘要，然后使用 artifact_save 保存为 tool-summary.txt，最后通过 artifact_read 回读该产物并告诉我结果。")
                .task("请先使用 directory_list 查看 ai-agent-station-study-tools-python/app/tools 目录，再使用 file_search 搜索 artifact_save 的实现位置，接着读取对应文件并整理一段中文摘要，然后使用 artifact_save 保存为 tool-summary.txt，最后通过 artifact_read 回读该产物并告诉我结果。")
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
        Assert.assertTrue(hasSuccessfulTool(context, "artifact_save"));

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

    private boolean hasSuccessfulTool(AgentContext context, String toolName) {
        return context.getToolExecutionResults().stream()
                .anyMatch(item -> toolName.equals(item.getToolName()) && item.isSuccess() && "python".equals(item.getSourceType()));
    }
}
