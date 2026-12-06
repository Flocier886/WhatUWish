package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ILlmInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IToolInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.llm.LlmRequest;
import com.flocier.domain.agent.runtime.llm.LlmResponse;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.mockito.Mockito;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

/**
 * T-20261206-11：流式开始前预分配的 llmInvocationId 必须被账本行采用，
 * 让 live delta 与最终 LLM_RESPONSE/LLM_REASONING 共用同一身份。
 */
public class LedgerInvocationIdPreallocationTest {

    private ILlmInvocationLedgerRepository llmInvocationRepository;
    private LedgerRecordingService service;

    @Before
    public void setUp() {
        ISessionLedgerRepository sessionRepository = Mockito.mock(ISessionLedgerRepository.class);
        IRunLedgerRepository runRepository = Mockito.mock(IRunLedgerRepository.class);
        llmInvocationRepository = Mockito.mock(ILlmInvocationLedgerRepository.class);
        IToolInvocationLedgerRepository toolRepository = Mockito.mock(IToolInvocationLedgerRepository.class);
        IArtifactLedgerRepository artifactRepository = Mockito.mock(IArtifactLedgerRepository.class);

        Mockito.when(runRepository.findByRunId(Mockito.anyString())).thenReturn(Optional.empty());
        Mockito.when(llmInvocationRepository.findByIdempotencyKey(Mockito.anyString()))
                .thenReturn(Optional.empty());

        service = new LedgerRecordingService(sessionRepository, runRepository, llmInvocationRepository,
                toolRepository, artifactRepository);
    }

    @Test
    public void usesPreallocatedInvocationIdFromAttributes() {
        LlmInvocationLedgerEntity entity = service.recordLlmCall(request("preallocated-id"), response());

        Assert.assertEquals("preallocated-id", entity.getLlmInvocationId());
        Mockito.verify(llmInvocationRepository).save(entity);
    }

    @Test
    public void fallsBackToRandomUuidWhenNotPreallocated() {
        LlmInvocationLedgerEntity entity = service.recordLlmCall(request(null), response());

        Assert.assertNotNull(entity.getLlmInvocationId());
        Assert.assertFalse(entity.getLlmInvocationId().isBlank());
        Assert.assertNotEquals("preallocated-id", entity.getLlmInvocationId());
    }

    private LlmRequest request(String llmInvocationId) {
        Map<String, Object> attributes = new LinkedHashMap<>();
        attributes.put("mode", "toolAsk");
        attributes.put("scene", "react_tool_ask");
        attributes.put("agentId", "react-agent");
        attributes.put("runId", "run-1");
        attributes.put("requestId", "request-1");
        attributes.put("sessionId", "session-1");
        attributes.put("traceId", "trace-1");
        attributes.put("step", 1);
        attributes.put("llmCallId", "call-1");
        if (llmInvocationId != null) {
            attributes.put("llmInvocationId", llmInvocationId);
        }
        return LlmRequest.builder()
                .model("test-model")
                .attributes(attributes)
                .build();
    }

    private LlmResponse response() {
        return LlmResponse.builder()
                .model("test-model")
                .provider("test-provider")
                .text("ok")
                .finishReason("STOP")
                .build();
    }
}
