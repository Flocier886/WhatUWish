package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.react.ReactFinalAnswerResolver;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.test.support.TemporarySchemaContextInitializer;
import com.flocier.test.support.TestSchemaGuard;
import org.junit.Assert;
import org.junit.Before;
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
@SpringBootTest
@ActiveProfiles("dev")
public class ReActPythonToolFlowLiveTest {

    @Autowired
    private ReActAgent reActAgent;

    @Autowired
    private ReactFinalAnswerResolver reactFinalAnswerResolver;

    @Autowired
    private LedgerQueryService ledgerQueryService;
    @Autowired
    private Environment environment;

    /** 本测试会登记 artifact ledger；写库前先证明目标是临时 schema。 */
    @Before
    public void requireTemporarySchema() {
        TestSchemaGuard.assertTemporarySchema(
                environment.getRequiredProperty("spring.datasource.mysql.url"));
    }

    @Test
    public void shouldRunReactWorkspaceWriteThenRegister() {
        String suffix = UUID.randomUUID().toString();
        String sessionId = "react-python-artifact-flow-" + suffix;
        String artifactName = "artifact-react-e2e-" + suffix + ".txt";
        String relativePath = "outputs/" + artifactName;
        String marker = "artifact-react-e2e-marker-20260722-" + suffix;
        String task = "请严格按顺序完成以下任务：第一步，必须调用 workspace_write，将文本 '" + marker
                + "' 写入 '" + relativePath + "'。第二步，必须调用 workspace_register 登记该路径。"
                + "第三步，用中文简短说明文件已写入并交付。";
        AgentContext context = AgentContext.builder()
                .requestId("react-python-artifact-flow-request-" + suffix)
                .sessionId(sessionId)
                .query(task)
                .task(task)
                .maxStep(4)
                .build();

        String reactResult = reActAgent.run(context);
        String finalAnswer = reactFinalAnswerResolver.resolve(context);

        Assert.assertNotNull(reactResult);
        Assert.assertFalse(reactResult.isBlank());
        Assert.assertNotNull(finalAnswer);
        Assert.assertFalse(finalAnswer.isBlank());
        Assert.assertNotNull(context.getAttribute("runId"));

        Assert.assertNotNull(context.getToolExecutionResults());
        Assert.assertFalse(context.getToolExecutionResults().isEmpty());
        ToolExecutionResult writeResult = findFirstTool(context, "workspace_write");
        ToolExecutionResult registerResult = findFirstTool(context, "workspace_register");
        Assert.assertNotNull(writeResult);
        Assert.assertTrue(writeResult.isSuccess());
        Assert.assertNotNull(registerResult);
        Assert.assertTrue(registerResult.isSuccess());
        Assert.assertTrue(registerResult.getLlmObservation().contains("已登记产物"));

        Object runIdValue = context.getAttribute("runId");
        String runId = runIdValue == null ? null : runIdValue.toString();
        List<ArtifactLedgerEntity> ledgerArtifacts = ledgerQueryService
                .queryArtifactsByRunIdAndToolCallId(runId, registerResult.getToolCallId());
        Assert.assertEquals(1, ledgerArtifacts.size());
        ArtifactLedgerEntity ledgerArtifact = ledgerArtifacts.get(0);
        Assert.assertEquals(artifactName, ledgerArtifact.getFileName());
        Assert.assertEquals("workspace_register", ledgerArtifact.getSourceType());
        Assert.assertTrue(ledgerArtifact.getIdempotencyKey().startsWith("artifact:"));
        Assert.assertTrue(ledgerArtifact.getIdempotencyKey().length() <= 80);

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
        Assert.assertEquals(finalAnswer, context.getResult());
        Assert.assertNotNull(context.getAttribute(ReActAgent.REACT_LAST_PROMPT_KEY));
    }

    private ToolExecutionResult findFirstTool(AgentContext context, String toolName) {
        return context.getToolExecutionResults().stream()
                .filter(item -> toolName.equals(item.getToolName()))
                .findFirst()
                .orElse(null);
    }
}
