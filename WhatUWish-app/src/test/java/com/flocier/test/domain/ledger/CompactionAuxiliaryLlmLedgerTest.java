package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ILlmInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IToolInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.LlmRequest;
import com.flocier.domain.agent.runtime.llm.LlmResponse;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * T-20261210-102 回归守卫：压缩摘要辅助 LLM 调用没有显式 runId 时，
 * 不得以 requestId 新建 Run（否则会话历史出现幽灵 RUNNING replay）。
 */
public class CompactionAuxiliaryLlmLedgerTest {

    private IRunLedgerRepository runRepository;
    private ILlmInvocationLedgerRepository llmInvocationRepository;
    private LedgerRecordingService service;

    @Before
    public void setUp() {
        ISessionLedgerRepository sessionRepository = Mockito.mock(ISessionLedgerRepository.class);
        runRepository = Mockito.mock(IRunLedgerRepository.class);
        llmInvocationRepository = Mockito.mock(ILlmInvocationLedgerRepository.class);
        IToolInvocationLedgerRepository toolRepository = Mockito.mock(IToolInvocationLedgerRepository.class);
        IArtifactLedgerRepository artifactRepository = Mockito.mock(IArtifactLedgerRepository.class);

        Mockito.when(runRepository.findByRunId(Mockito.anyString())).thenReturn(Optional.empty());
        Mockito.when(llmInvocationRepository.findByIdempotencyKey(Mockito.anyString()))
                .thenReturn(Optional.empty());

        service = new LedgerRecordingService(sessionRepository, runRepository,
                llmInvocationRepository, toolRepository, artifactRepository);
    }

    @Test
    public void auxiliaryCompactionSceneWithoutRunIdCreatesNoRunAndWritesNoLedger() {
        LlmInvocationLedgerEntity entity = service.recordLlmCall(
                request("working_memory_compaction", null), response());

        Assert.assertNull(entity);
        Mockito.verifyNoInteractions(runRepository);
        Mockito.verifyNoInteractions(llmInvocationRepository);
    }

    @Test
    public void auxiliaryCompactionSceneWithExplicitRunIdStillRecords() {
        LlmInvocationLedgerEntity entity = service.recordLlmCall(
                request("working_memory_compaction", "run-current"), response());

        Assert.assertNotNull(entity);
        Assert.assertEquals("run-current", entity.getRunId());
        Mockito.verify(llmInvocationRepository).save(entity);
        Mockito.verify(runRepository).save(Mockito.argThat(run -> "run-current".equals(run.getRunId())));
    }

    @Test
    public void normalSceneWithoutRunIdKeepsImplicitRunBehavior() {
        LlmInvocationLedgerEntity entity = service.recordLlmCall(
                request("react_tool_ask", null), response());

        Assert.assertNotNull(entity);
        Assert.assertEquals("request-1", entity.getRunId());
        Mockito.verify(runRepository).save(Mockito.argThat(run -> "request-1".equals(run.getRunId())));
        Mockito.verify(llmInvocationRepository).save(entity);
    }

    private LlmRequest request(String scene, String runId) {
        Map<String, Object> attributes = new LinkedHashMap<>();
        attributes.put("scene", scene);
        attributes.put("requestId", "request-1");
        attributes.put("sessionId", "session-1");
        attributes.put("traceId", "trace-1");
        attributes.put("agentId", "react-agent");
        if (runId != null) {
            attributes.put("runId", runId);
        }
        return LlmRequest.builder()
                .model("test-model")
                .messages(List.of(LlmMessage.builder()
                        .role(LlmMessageRole.USER)
                        .content("summarize conversation")
                        .build()))
                .attributes(attributes)
                .build();
    }

    private LlmResponse response() {
        return LlmResponse.builder()
                .model("test-model")
                .provider("test-provider")
                .text("summary")
                .finishReason("STOP")
                .build();
    }
}
