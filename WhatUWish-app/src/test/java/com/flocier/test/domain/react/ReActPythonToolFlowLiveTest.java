package com.flocier.test.domain.react;

import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeBinding;
import com.flocier.domain.agent.runtime.agent.react.ReActAgent;
import com.flocier.domain.agent.runtime.agent.react.ReactFinalAnswerResolver;
import com.flocier.domain.agent.runtime.agent.tool.ToolExecutionResult;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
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
    private ReactFinalAnswerResolver reactFinalAnswerResolver;

    @Autowired
    private LedgerQueryService ledgerQueryService;

    @Test
    public void shouldRunReactArtifactSaveThenReadByStorageKey() {
        String suffix = UUID.randomUUID().toString();
        String sessionId = "react-python-artifact-flow-" + suffix;
        String artifactName = "artifact-react-e2e-" + suffix + ".txt";
        String marker = "artifact-react-e2e-marker-20260722-" + suffix;
        String task = "请严格按顺序完成以下任务：第一步，必须调用 artifact_save，将文本 '" + marker
                + "' 保存为 '" + artifactName + "'。第二步，从 artifact_save 返回的 observation 中取得 artifactId，"
                + "必须调用 artifact_read(artifactId=...) 回读该文件，禁止使用 path、name 或 storageKey 参数。"
                + "第三步，确认读取结果包含原始文本后，用中文简短说明完成情况。";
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
        ToolExecutionResult saveResult = findFirstTool(context, "artifact_save");
        ToolExecutionResult readResult = findFirstTool(context, "artifact_read");
        Assert.assertNotNull(saveResult);
        Assert.assertTrue(saveResult.isSuccess());
        Assert.assertTrue(saveResult.getLlmObservation().contains("artifactId"));
        Assert.assertNotNull(readResult);
        Assert.assertTrue(readResult.isSuccess());
        Assert.assertTrue(readResult.getOutputText().contains(marker));
        ArtifactRuntimeBinding runtimeBinding = context.requireArtifactRuntimeRegistry().listBindings().stream()
                .filter(binding -> binding.getDescriptor() != null
                        && artifactName.equals(binding.getDescriptor().getFileName())
                        && binding.getDescriptor().getStorageKey() != null
                        && !binding.getDescriptor().getStorageKey().isBlank())
                .findFirst()
                .orElse(null);
        Assert.assertNotNull(runtimeBinding);

        Object runIdValue = context.getAttribute("runId");
        String runId = runIdValue == null ? null : runIdValue.toString();
        List<ArtifactLedgerEntity> ledgerArtifacts = ledgerQueryService
                .queryArtifactsByRunIdAndToolCallId(runId, saveResult.getToolCallId());
        Assert.assertEquals(1, ledgerArtifacts.size());
        ArtifactLedgerEntity ledgerArtifact = ledgerArtifacts.get(0);
        Assert.assertEquals(runtimeBinding.getDescriptor().getArtifactId(), ledgerArtifact.getArtifactId());
        Assert.assertEquals(runtimeBinding.getDescriptor().getStorageKey(), ledgerArtifact.getStorageKey());
        Assert.assertEquals("artifact_save", ledgerArtifact.getSourceType());
        Assert.assertTrue(ledgerArtifact.getIdempotencyKey().startsWith("artifact:"));
        Assert.assertEquals(57, ledgerArtifact.getIdempotencyKey().length());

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
