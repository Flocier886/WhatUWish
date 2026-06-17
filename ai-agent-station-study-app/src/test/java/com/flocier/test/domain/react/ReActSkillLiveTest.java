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
import java.util.Map;
import java.util.UUID;

@RunWith(SpringRunner.class)
@SpringBootTest
@ActiveProfiles("dev")
public class ReActSkillLiveTest {

    @Autowired
    private ReActAgent reActAgent;

    @Autowired
    private SummaryAgent summaryAgent;

    @Test
    public void shouldRunReactFlowAndExecuteSkillForReadmeSummary() {
        String sessionId = "react-skill-live-" + UUID.randomUUID();
        AgentContext context = AgentContext.builder()
                .requestId("react-skill-live-request-1")
                .sessionId(sessionId)
                .query("请调用 skill_execute_tool 执行 workspace-readme-summarizer，读取 ai-agent-station-study-tools-python/README.md，并给出中文摘要。")
                .task("请调用 skill_execute_tool 执行 workspace-readme-summarizer，读取 ai-agent-station-study-tools-python/README.md，并给出中文摘要。")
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
        Assert.assertTrue(hasSuccessfulSkillExecution(context, "workspace-readme-summarizer"));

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
    public void shouldRunReactFlowAndExecuteSkillForReadmeSummaryAndArtifactSave() {
        String sessionId = "react-skill-artifact-live-" + UUID.randomUUID();
        AgentContext context = AgentContext.builder()
                .requestId("react-skill-artifact-live-request-1")
                .sessionId(sessionId)
                .query("请调用 skill_execute_tool 执行 workspace-readme-summarizer，读取 ai-agent-station-study-tools-python/README.md，整理中文摘要，并保存为 readme-summary.txt，最后告诉我保存结果。")
                .task("请调用 skill_execute_tool 执行 workspace-readme-summarizer，读取 ai-agent-station-study-tools-python/README.md，整理中文摘要，并保存为 readme-summary.txt，最后告诉我保存结果。")
                .maxStep(6)
                .build();

        String reactResult = reActAgent.run(context);
        String finalSummary = summaryAgent.run(context);

        Assert.assertNotNull(reactResult);
        Assert.assertFalse(reactResult.isBlank());
        Assert.assertNotNull(finalSummary);
        Assert.assertFalse(finalSummary.isBlank());
        Assert.assertTrue(hasSuccessfulSkillExecution(context, "workspace-readme-summarizer"));

        ToolExecutionResult skillResult = findSkillExecution(context, "workspace-readme-summarizer");
        Assert.assertNotNull(skillResult);
        Assert.assertTrue(skillResult.getAttributes().containsKey("skillExecutionId"));
        Assert.assertTrue(skillResult.getAttributes().containsKey("skillResultSummary"));
    }

    private boolean hasSuccessfulSkillExecution(AgentContext context, String skillName) {
        return context.getToolExecutionResults().stream()
                .anyMatch(item -> "skill_execute_tool".equals(item.getToolName())
                        && item.isSuccess()
                        && "skill".equals(item.getSourceType())
                        && skillName.equals(String.valueOf(item.getAttributes().get("skillName"))));
    }

    private ToolExecutionResult findSkillExecution(AgentContext context, String skillName) {
        return context.getToolExecutionResults().stream()
                .filter(item -> "skill_execute_tool".equals(item.getToolName()))
                .filter(item -> skillName.equals(String.valueOf(item.getAttributes().get("skillName"))))
                .findFirst()
                .orElse(null);
    }
}
