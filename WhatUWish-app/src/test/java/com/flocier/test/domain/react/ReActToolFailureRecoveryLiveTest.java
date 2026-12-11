package com.flocier.test.domain.react;

import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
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

/**
 * 失败与无结果恢复 live 验证：真实模型、真实 skill/Python 工具链。
 *
 * <p>覆盖 improve-tool-llm-observations 的“失败/无结果场景给出恢复信息”，
 * 并确认模型不会因空泛 observation 反复重试到最大步数、Run 能正常终止。</p>
 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("dev")
public class ReActToolFailureRecoveryLiveTest {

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
        Assume.assumeTrue("失败恢复 live 需显式开启：-Dreact.recovery.live=true",
                Boolean.getBoolean("react.recovery.live"));
    }

    @Test
    public void shouldRecoverFromSkillViewFailureUsingAvailableFiles() throws Exception {
        String sessionId = "skill-failure-recovery-" + UUID.randomUUID();
        String task = "请严格按顺序完成以下验证任务，不要跳步：\n"
                + "1. 第一步必须调用 skill_view，参数 name=\"master-style-fixture\"、"
                + "file_path=\"references/missing-guide.md\"；即使你知道它可能不存在，也必须先这样调用一次。\n"
                + "2. 第二步读取上一步 observation 中给出的可用文件，改用真实存在的 "
                + "file_path=\"references/guide.md\" 再次调用 skill_view。\n"
                + "3. 第三步用中文原样引用 guide 中的验证句，说明恢复成功。";
        AgentContext context = run(sessionId, task, 6);

        ToolExecutionResult failed = context.getToolExecutionResults().stream()
                .filter(item -> "skill_view".equals(item.getToolName()) && !item.isSuccess())
                .filter(item -> argument(item, "file_path").contains("missing-guide.md"))
                .findFirst()
                .orElse(null);
        Assert.assertNotNull("模型应先触发一次 skill_view 失败调用", failed);
        Assert.assertTrue("失败 observation 必须包含失败原因",
                observation(failed).contains("Skill file not found"));
        Assert.assertTrue("失败 observation 必须给出可执行的恢复信息（可用文件）",
                observation(failed).contains("可用文件"));

        ToolExecutionResult recovered = successfulGuideRead(context);
        Assert.assertNotNull("模型应根据可用文件恢复并读到 guide 真实内容", recovered);
        Assert.assertTrue(observation(recovered).contains(GUIDE_VALIDATION_PHRASE));

        long failedAttempts = context.getToolExecutionResults().stream()
                .filter(item -> "skill_view".equals(item.getToolName()) && !item.isSuccess())
                .filter(item -> argument(item, "file_path").contains("missing-guide.md"))
                .count();
        Assert.assertTrue("同一失败入参不应反复重试到最大步数，实际次数=" + failedAttempts,
                failedAttempts <= 2);
        assertRunTerminated(context, 6);
    }

    @Test
    public void shouldRecoverFromNoResultSkillSearch() throws Exception {
        // skill 检索按 token 模糊匹配，不能使用 "no such skill" 之类会命中通用词的关键词；
        // 这里用纯生僻 token + 不存在的分类，保证可重复地得到 0 项。
        String missingQuery = "zzzxqvqwvbk";
        String missingCategory = "zzzxqv-no-such-category";
        String sessionId = "skill-no-result-recovery-" + UUID.randomUUID();
        String task = "请严格按顺序完成以下验证任务，不要跳步：\n"
                + "1. 第一步必须调用 skills_search，query=\"" + missingQuery + "\"、category=\""
                + missingCategory + "\"；预期没有匹配结果。\n"
                + "2. 第二步根据上一步 observation 的下一步提示恢复，改用 skills_search，"
                + "去掉 category，query=\"master-style-fixture\" 找到目标 skill。\n"
                + "3. 第三步调用 skill_view，name=\"master-style-fixture\"、"
                + "file_path=\"references/guide.md\"，读取并原样引用其中的验证句。";
        AgentContext context = run(sessionId, task, 6);

        ToolExecutionResult empty = context.getToolExecutionResults().stream()
                .filter(item -> "skills_search".equals(item.getToolName()) && item.isSuccess())
                .filter(item -> argument(item, "query").contains(missingQuery)
                        && argument(item, "category").contains(missingCategory))
                .findFirst()
                .orElse(null);
        Assert.assertNotNull("模型应先执行一次无结果的 skills_search", empty);
        Assert.assertTrue("无结果 observation 必须明确告知 0 项", observation(empty).contains("0 项"));
        Assert.assertTrue("无结果 observation 必须给出下一步提示",
                observation(empty).contains("skill_view") || observation(empty).contains("建议"));

        ToolExecutionResult hit = context.getToolExecutionResults().stream()
                .filter(item -> "skills_search".equals(item.getToolName()) && item.isSuccess())
                .filter(item -> observation(item).contains("master-style-fixture"))
                .findFirst()
                .orElse(null);
        Assert.assertNotNull("模型应改写查询并找到目标 skill", hit);

        ToolExecutionResult guide = successfulGuideRead(context);
        Assert.assertNotNull("恢复后应读到 guide 真实内容", guide);
        Assert.assertTrue(observation(guide).contains(GUIDE_VALIDATION_PHRASE));
        assertRunTerminated(context, 6);
    }

    private AgentContext run(String sessionId, String task, int maxStep) throws Exception {
        AgentContext context = AgentContext.builder()
                .requestId(sessionId + "-request")
                .sessionId(sessionId)
                .query(task)
                .task(task)
                .maxStep(maxStep)
                .build();
        workflow.execute(ExecuteCommandEntity.builder()
                .aiAgentId("react-runtime")
                .sessionId(sessionId)
                .message(task)
                .maxStep(maxStep)
                .build(), context);
        return context;
    }

    private ToolExecutionResult successfulGuideRead(AgentContext context) {
        return context.getToolExecutionResults().stream()
                .filter(item -> "skill_view".equals(item.getToolName()) && item.isSuccess())
                .filter(item -> argument(item, "file_path").contains("references/guide.md"))
                .filter(item -> observation(item).contains(GUIDE_VALIDATION_PHRASE))
                .findFirst()
                .orElse(null);
    }

    private void assertRunTerminated(AgentContext context, int maxStep) {
        Assert.assertNotNull("Run 必须正常结束", context.getResult());
        Assert.assertNotNull(context.getAttribute("runId"));
        Assert.assertTrue("不应跑到最大步数后才停止，currentStep=" + context.getCurrentStep(),
                context.getCurrentStep() < maxStep);
        List<ToolExecutionResult> results = context.getToolExecutionResults();
        Assert.assertNotNull(results);
        Assert.assertFalse(results.isEmpty());
    }

    private String argument(ToolExecutionResult result, String name) {
        if (result == null || result.getArguments() == null || result.getArguments().get(name) == null) {
            return "";
        }
        return String.valueOf(result.getArguments().get(name)).replace('\\', '/');
    }

    private String observation(ToolExecutionResult result) {
        return result == null ? "" : result.getPreferredObservationText();
    }
}
