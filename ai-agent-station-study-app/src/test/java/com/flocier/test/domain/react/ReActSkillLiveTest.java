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
public class ReActSkillLiveTest {

    @Autowired
    private ReActAgent reActAgent;

    @Autowired
    private SummaryAgent summaryAgent;

    @Test
    public void shouldRunReactFlowWithMasterStyleSkillTools() {
        String sessionId = "react-master-style-skill-live-" + UUID.randomUUID();
        String task = "请使用 master-style skill 工具链完成一次测试："
                + "先调用 skill_tool 查看可用 skill，再读取 master-style-fixture 的说明，"
                + "必要时查看 references/guide.md，最后总结这个 skill 的用途。"
                + "不要调用 skill_execute_tool。";
        AgentContext context = AgentContext.builder()
                .requestId("react-master-style-skill-live-request-8")
                .sessionId(sessionId)
                .query(task)
                .task(task)
                .maxStep(6)
                .build();

        assertReactFinished(context);

        Assert.assertNotNull(context.getToolExecutionResults());
        Assert.assertFalse(context.getToolExecutionResults().isEmpty());
        Assert.assertTrue(hasSuccessfulTool(context, "skill_tool"));
        Assert.assertTrue(hasSuccessfulTool(context, "skill_read_tool")
                || hasSuccessfulTool(context, "skill_list_directory_tool")
                || hasSuccessfulTool(context, "skill_grep_tool")
                || hasSuccessfulTool(context, "skill_glob_tool"));
        Assert.assertFalse(hasTool(context, "skill_execute_tool"));

        assertToolCallingMemory(context);
        assertTraceRecorded(context);
    }

    @Test
    public void shouldRunReactFlowAndExecuteRegisteredSkillScript() {
        String sessionId = "react-master-style-skill-script-live-" + UUID.randomUUID();
        String task = "请使用 master-style skill 工具链执行一次注册脚本测试："
                + "先调用 skill_tool 找到 master-style-fixture，"
                + "再调用 skill_script_runner_tool 执行它的 summarize 脚本，"
                + "arguments.text 使用“这是一次 master 风格 skill runtime 测试”。"
                + "不要调用 skill_execute_tool。";
        AgentContext context = AgentContext.builder()
                .requestId("react-master-style-skill-script-live-request-8")
                .sessionId(sessionId)
                .query(task)
                .task(task)
                .maxStep(6)
                .build();

        assertReactFinished(context);

        ToolExecutionResult scriptResult = findFirstTool(context, "skill_script_runner_tool");
        Assert.assertNotNull(scriptResult);
        Assert.assertTrue(scriptResult.isSuccess());
        Assert.assertFalse(hasTool(context, "skill_execute_tool"));
        Assert.assertNotNull(scriptResult.getArtifactRefs());
        Assert.assertFalse(scriptResult.getArtifactRefs().isEmpty());
    }

    private void assertReactFinished(AgentContext context) {
        String reactResult = reActAgent.run(context);
        String finalSummary = summaryAgent.run(context);

        Assert.assertNotNull(reactResult);
        Assert.assertFalse(reactResult.isBlank());
        Assert.assertNotNull(finalSummary);
        Assert.assertFalse(finalSummary.isBlank());
        Assert.assertNotNull(context.getAttribute("runId"));
    }

    private void assertToolCallingMemory(AgentContext context) {
        Assert.assertTrue(context.getMemory().stream().anyMatch(message ->
                message.getRole() == LlmMessageRole.ASSISTANT
                        && message.getToolCalls() != null
                        && !message.getToolCalls().isEmpty()));
        Assert.assertTrue(context.getMemory().stream().anyMatch(message ->
                message.getRole() == LlmMessageRole.TOOL
                        && message.getToolCallId() != null
                        && !message.getToolCallId().isBlank()));
    }

    private void assertTraceRecorded(AgentContext context) {
        List<String> trace = context.getAttribute(ReActAgent.REACT_TRACE_KEY);
        Assert.assertNotNull(trace);
        Assert.assertFalse(trace.isEmpty());
        Assert.assertNotNull(context.getAttribute(SummaryAgent.FINAL_SUMMARY_KEY));
        Assert.assertNotNull(context.getAttribute(ReActAgent.REACT_LAST_PROMPT_KEY));
    }

    private boolean hasSuccessfulTool(AgentContext context, String toolName) {
        return context.getToolExecutionResults().stream()
                .anyMatch(item -> toolName.equals(item.getToolName()) && item.isSuccess());
    }

    private boolean hasTool(AgentContext context, String toolName) {
        return context.getToolExecutionResults().stream()
                .anyMatch(item -> toolName.equals(item.getToolName()));
    }

    private ToolExecutionResult findFirstTool(AgentContext context, String toolName) {
        return context.getToolExecutionResults().stream()
                .filter(item -> toolName.equals(item.getToolName()))
                .findFirst()
                .orElse(null);
    }
}
