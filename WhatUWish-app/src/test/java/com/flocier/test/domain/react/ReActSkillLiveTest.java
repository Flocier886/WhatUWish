package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import org.junit.Assert;
import org.junit.Assume;
import org.junit.Before;
import org.junit.BeforeClass;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.env.Environment;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;

import java.util.List;
import java.util.UUID;

@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("dev")
public class ReActSkillLiveTest {

    /** runtime/skills/master-style-fixture/references/guide.md 中的真实验证句。 */
    private static final String GUIDE_VALIDATION_PHRASE = "master-style skill lookup works";

    @Autowired
    private ReactAgentWorkflowExecuteStrategy workflow;
    @Autowired
    private Environment environment;

    /** 本测试通过正式工作流写 ledger/工作记忆；写库前先证明目标是临时 schema。 */
    @Before
    public void requireTemporarySchema() {
        TestSchemaGuard.assertTemporarySchema(
                environment.getRequiredProperty("spring.datasource.mysql.url"));
    }

    @BeforeClass
    public static void explicitOptIn() {
        Assume.assumeTrue("真实模型验收需显式开启", Boolean.getBoolean("skill.migration.live"));
    }

    @Test
    public void shouldRunReactFlowWithMasterStyleSkillTools() throws Exception {
        String sessionId = "skill-read-" + UUID.randomUUID();
        String task = "请查找 master-style-fixture 这个 skill，读取它的说明和 references/guide.md，"
                + "最后简要总结它的用途，并引用参考资料中的一个具体信息。";
        AgentContext context = AgentContext.builder()
                .requestId("skill-read-" + UUID.randomUUID())
                .sessionId(sessionId)
                .query(task)
                .task(task)
                .maxStep(10)
                .build();

        assertReactFinished(context);

        Assert.assertNotNull(context.getToolExecutionResults());
        Assert.assertFalse(context.getToolExecutionResults().isEmpty());
        Assert.assertTrue(hasSuccessfulTool(context, "skill_view"));
        assertGuideContentRead(context);
        assertNoLegacyTools(context);

        assertToolCallingMemory(context);
        assertTraceRecorded(context);
    }

    @Test
    public void shouldRunReactFlowAndExecuteRegisteredSkillScript() throws Exception {
        String sessionId = "skill-script-" + UUID.randomUUID();
        String task = "请找到并阅读 master-style-fixture skill，按其中的说明用 bash 执行 summarize 脚本，"
                + "处理文字“这是一次 skill runtime 迁移测试”，并交付脚本生成的 summary.txt 文件。";
        AgentContext context = AgentContext.builder()
                .requestId("skill-script-" + UUID.randomUUID())
                .sessionId(sessionId)
                .query(task)
                .task(task)
                .maxStep(10)
                .build();

        assertReactFinished(context);

        ToolExecutionResult scriptResult = findFirstTool(context, "bash");
        Assert.assertNotNull(scriptResult);
        Assert.assertTrue(scriptResult.isSuccess());
        assertNoLegacyTools(context);
        Assert.assertNotNull(scriptResult.getArtifactRefs());
        Assert.assertFalse(scriptResult.getArtifactRefs().isEmpty());
    }

    private void assertReactFinished(AgentContext context) throws Exception {
        workflow.execute(ExecuteCommandEntity.builder().aiAgentId("react-runtime")
                .sessionId(context.getSessionId()).message(context.getTask()).maxStep(10).build(), context);
        Assert.assertNotNull(context.getResult());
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
        Assert.assertNotNull(context.getAttribute(ReActAgent.REACT_LAST_PROMPT_KEY));
    }

    private void assertNoLegacyTools(AgentContext context) {
        for (String name : List.of("skill_tool", "skill_read_tool", "skill_list_directory_tool",
                "skill_glob_tool", "skill_grep_tool", "skill_script_runner_tool")) {
            Assert.assertFalse("旧 skill 工具仍被调用：" + name, hasTool(context, name));
        }
    }

    /**
     * 模型可以用 workspace_read 或 skill_view(file_path) 两条等价路径读取 guide；
     * 断言焦点是“读到真实 guide 内容”，不是某一个写死的工具名。
     */
    private void assertGuideContentRead(AgentContext context) {
        ToolExecutionResult viaSkillView = context.getToolExecutionResults().stream()
                .filter(item -> "skill_view".equals(item.getToolName()) && item.isSuccess())
                .filter(item -> argument(item, "file_path").contains("references/guide.md"))
                .filter(item -> observation(item).contains(GUIDE_VALIDATION_PHRASE))
                .findFirst()
                .orElse(null);
        ToolExecutionResult viaWorkspace = context.getToolExecutionResults().stream()
                .filter(item -> "workspace_read".equals(item.getToolName()) && item.isSuccess())
                .filter(item -> observation(item).contains(GUIDE_VALIDATION_PHRASE))
                .findFirst()
                .orElse(null);

        ToolExecutionResult reader = viaSkillView != null ? viaSkillView : viaWorkspace;
        Assert.assertNotNull("应通过 skill_view(file_path=references/guide.md) 或 workspace_read 读到 guide 真实内容",
                reader);
        Assert.assertTrue("observation 必须包含 guide 的可识别正文，不能只断言工具调用成功",
                observation(reader).contains(GUIDE_VALIDATION_PHRASE));
    }

    private String argument(ToolExecutionResult result, String name) {
        if (result == null || result.getArguments() == null || result.getArguments().get(name) == null) {
            return "";
        }
        return String.valueOf(result.getArguments().get(name)).replace('\\', '/');
    }

    private String observation(ToolExecutionResult result) {
        if (result == null) {
            return "";
        }
        return result.getPreferredObservationText();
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
