package com.flocier.test.domain.react;

import com.flocier.domain.agent.execute.model.ExecuteCommandEntity;
import com.flocier.domain.agent.execute.react.ReactAgentWorkflowExecuteStrategy;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.llm.LLM;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import org.junit.Assert;
import org.junit.Assume;
import org.junit.Before;
import org.junit.BeforeClass;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.SpyBean;
import org.springframework.core.env.Environment;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.junit4.SpringRunner;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.UUID;

/**
 * live prompt 正文捕获：用 Spy 记录真实模型请求，验证首轮/后续轮的实际消息组合。
 *
 * <p>只捕获 {@code toolAsk}（ReAct 决策），终答已由主链最后一条 assistant 文本承担，不存在二次摘要调用。</p>
 */
@RunWith(SpringRunner.class)
@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("dev")
public class ReActPromptLiveCaptureTest {

    @SpyBean
    private LLM llm;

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
        Assume.assumeTrue("live prompt 捕获需显式开启：-Dreact.prompt.live=true",
                Boolean.getBoolean("react.prompt.live"));
    }

    @Test
    public void shouldCaptureLivePromptBodiesWithoutDuplicateInjection() throws Exception {
        String suffix = UUID.randomUUID().toString();
        String marker = "PROMPT-LIVE-MARKER-" + suffix;
        String artifactName = "prompt-live-" + suffix + ".txt";
        String task = "请严格按顺序完成：第一步调用 workspace_write，将文本 '" + marker + "' 写入 '"
                + "outputs/" + artifactName + "'；第二步调用 workspace_register 登记该路径；"
                + "第三步用一句中文说明完成。";
        AgentContext context = AgentContext.builder()
                .requestId("prompt-live-" + suffix)
                .sessionId("prompt-live-" + suffix)
                .query(task)
                .task(task)
                .maxStep(4)
                .build();

        workflow.execute(ExecuteCommandEntity.builder()
                .aiAgentId("react-runtime")
                .sessionId(context.getSessionId())
                .message(task)
                .maxStep(4)
                .build(), context);

        ArgumentCaptor<ToolAskRequest> captor = ArgumentCaptor.forClass(ToolAskRequest.class);
        Mockito.verify(llm, Mockito.atLeast(2)).toolAsk(captor.capture());
        List<ToolAskRequest> requests = captor.getAllValues();
        Assert.assertTrue("至少应捕获首轮与后续轮请求，实际=" + requests.size(), requests.size() >= 2);

        String firstSystem = requests.get(0).getMessages().get(0).getContent();
        Assert.assertNotNull(firstSystem);
        for (int turn = 0; turn < requests.size(); turn++) {
            List<LlmMessage> messages = requests.get(turn).getMessages();
            Assert.assertEquals("首轮/每轮 SYSTEM 必须稳定复用", firstSystem, messages.get(0).getContent());
            Assert.assertEquals(LlmMessageRole.SYSTEM, messages.get(0).getRole());
            assertNoDynamicPlaceholders(messages.get(0).getContent());
            Assert.assertFalse("任务不得写回 SYSTEM", messages.get(0).getContent().contains(marker));
            // marker 也是 artifact 正文，会出现在 TOOL observation；任务重复只按 USER 消息判定。
            int userTaskOccurrences = messages.stream()
                    .filter(message -> message.getRole() == LlmMessageRole.USER)
                    .mapToInt(message -> occurrences(message.getContent(), marker))
                    .sum();
            Assert.assertEquals("任务只应作为 USER 内容出现一次", 1, userTaskOccurrences);
            if (turn == 0) {
                Assert.assertEquals("首轮只能有 SYSTEM + USER",
                        List.of(LlmMessageRole.SYSTEM, LlmMessageRole.USER),
                        messages.stream().map(LlmMessage::getRole).toList());
            } else {
                assertLaterTurnLastFieldsAppearOnce(messages);
            }
        }

        Assert.assertNotNull(context.getResult());
        Assert.assertNotNull(context.getAttribute(ReActAgent.REACT_LAST_PROMPT_KEY));
        writeEvidence(requests, context);
    }

    private void assertLaterTurnLastFieldsAppearOnce(List<LlmMessage> messages) {
        List<LlmMessage> assistants = messages.stream()
                .filter(message -> message.getRole() == LlmMessageRole.ASSISTANT)
                .filter(message -> message.getToolCalls() != null && !message.getToolCalls().isEmpty())
                .toList();
        Assert.assertFalse("后续轮应包含带 toolCalls 的 ASSISTANT 消息", assistants.isEmpty());
        // 真实模型允许不带 thought；只有非空 thought 才做“只出现一次”断言。
        String thought = assistants.get(0).getContent();
        if (thought != null && !thought.isBlank()) {
            Assert.assertEquals("同一 thought 不得重复", 1, occurrences(join(messages), thought));
        }

        List<LlmMessage> tools = messages.stream()
                .filter(message -> message.getRole() == LlmMessageRole.TOOL)
                .toList();
        Assert.assertFalse("后续轮应包含 TOOL 消息", tools.isEmpty());
        for (LlmMessage tool : tools) {
            Assert.assertFalse("TOOL observation 不得为空", tool.getContent() == null || tool.getContent().isBlank());
            Assert.assertEquals("同一 TOOL observation 不得重复出现", 1,
                    occurrences(join(messages), tool.getContent()));
        }
    }

    private void writeEvidence(List<ToolAskRequest> requests, AgentContext context) throws Exception {
        Path dir = evidenceDir();
        Files.createDirectories(dir);
        for (int turn = 0; turn < requests.size(); turn++) {
            StringBuilder body = new StringBuilder("turn=").append(turn + 1)
                    .append("; requestId=").append(context.getRequestId()).append('\n');
            for (LlmMessage message : requests.get(turn).getMessages()) {
                body.append("\n--- role=").append(message.getRole());
                if (message.getToolCallId() != null) body.append("; toolCallId=").append(message.getToolCallId());
                if (message.getToolCalls() != null && !message.getToolCalls().isEmpty()) {
                    body.append("; toolCalls=").append(message.getToolCalls().size());
                }
                body.append(" ---\n").append(message.getContent() == null ? "" : message.getContent()).append('\n');
            }
            Files.writeString(dir.resolve("live-prompt-turn-" + (turn + 1) + ".txt"),
                    body.toString(), StandardCharsets.UTF_8);
        }
        Files.writeString(dir.resolve("live-prompt-summary.txt"),
                "turns=" + requests.size() + "\nrunId=" + context.getAttribute("runId")
                        + "\nmaxStep=" + context.getMaxStep()
                        + "\ncurrentStep=" + context.getCurrentStep()
                        + "\nfinishReason=" + context.getFinishReason() + "\n",
                StandardCharsets.UTF_8);
    }

    private Path evidenceDir() {
        Path moduleDocs = Paths.get("..", "docs", "evidence", "T-20261203-43");
        if (Files.exists(Paths.get("..", "docs"))) {
            return moduleDocs;
        }
        return Paths.get("docs", "evidence", "T-20261203-43");
    }

    private void assertNoDynamicPlaceholders(String prompt) {
        for (String name : List.of("task", "query", "current_step", "max_step", "memory_prompt",
                "memory", "last_thought", "last_observation")) {
            Assert.assertFalse("SYSTEM 不得保留动态占位符 {{" + name + "}}",
                    prompt.contains("{{" + name + "}}"));
        }
    }

    private int occurrences(String text, String marker) {
        if (text == null || marker == null || marker.isEmpty()) {
            return 0;
        }
        int count = 0;
        int index = 0;
        while ((index = text.indexOf(marker, index)) >= 0) {
            count++;
            index += marker.length();
        }
        return count;
    }

    private String join(List<LlmMessage> messages) {
        StringBuilder text = new StringBuilder();
        for (LlmMessage message : messages) {
            text.append(message.getContent() == null ? "" : message.getContent()).append('\n');
        }
        return text.toString();
    }
}
