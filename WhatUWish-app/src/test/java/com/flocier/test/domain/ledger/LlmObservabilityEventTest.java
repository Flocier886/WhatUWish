package com.flocier.test.domain.ledger;

import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.event.ContextUsagePayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.LlmUsage;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

/**
 * CONTEXT_USAGE 只在实测 promptTokens 存在时发布；cached 缺失标 NOT_SUPPORTED。
 */
public class LlmObservabilityEventTest {

    private final List<RuntimeEventDraft> published = new ArrayList<>();
    private LedgerFactService factService;

    @Before
    public void setUp() {
        InMemorySessionLedgerRepository sessions = new InMemorySessionLedgerRepository();
        InMemoryRunLedgerRepository runs = new InMemoryRunLedgerRepository();
        InMemoryLlmInvocationLedgerRepository llms = new InMemoryLlmInvocationLedgerRepository();
        InMemoryToolInvocationLedgerRepository tools = new InMemoryToolInvocationLedgerRepository();
        InMemoryArtifactLedgerRepository artifacts = new InMemoryArtifactLedgerRepository();
        LedgerRecordingService recording = new LedgerRecordingService(sessions, runs, llms, tools, artifacts);
        LedgerQueryService query = new LedgerQueryService(sessions, runs, llms, tools, artifacts);
        factService = new LedgerFactService(recording, query, new RuntimeEventMapper(), published::add);
    }

    @Test
    public void publishesMeasuredContextUsageAndMarksCacheNotSupported() {
        factService.recordToolAsk(request(),
                ToolAskResponse.builder()
                        .completed(true)
                        .thought("done")
                        .usage(LlmUsage.builder()
                                .promptTokens(10)
                                .completionTokens(20)
                                .totalTokens(30)
                                .contextWindowTokens(128_000)
                                .build())
                        .build());

        RuntimeEventDraft usageDraft = only(RuntimeEventType.CONTEXT_USAGE);
        ContextUsagePayload payload = (ContextUsagePayload) usageDraft.getPayload();
        assertEquals(Integer.valueOf(10), payload.getPromptTokens());
        assertEquals(Integer.valueOf(20), payload.getCompletionTokens());
        assertEquals(Integer.valueOf(128_000), payload.getMaxTokens());
        assertEquals(Integer.valueOf(10), payload.getUsed());
        assertEquals("measured", payload.getSource());
        assertEquals("NOT_SUPPORTED", payload.getCacheStatus());
        assertEquals(RuntimeEventType.CONTEXT_USAGE, usageDraft.getEventType());
    }

    @Test
    public void doesNotPublishFakeContextUsageWithoutMeasuredUsage() {
        factService.recordToolAsk(request(),
                ToolAskResponse.builder()
                        .completed(true)
                        .thought("done")
                        .build());

        RuntimeEventDraft usageDraft = published.stream()
                .filter(item -> item.getEventType() == RuntimeEventType.CONTEXT_USAGE)
                .findFirst().orElse(null);
        assertNull(usageDraft);
    }

    private RuntimeEventDraft only(RuntimeEventType type) {
        List<RuntimeEventDraft> matches = published.stream()
                .filter(item -> item.getEventType() == type)
                .toList();
        assertEquals("expected exactly one " + type, 1, matches.size());
        return matches.get(0);
    }

    private ToolAskRequest request() {
        Map<String, Object> attributes = new LinkedHashMap<>();
        attributes.put("requestId", "request-observe");
        attributes.put("sessionId", "session-observe");
        attributes.put("runId", "run-observe");
        attributes.put("traceId", "trace-observe");
        attributes.put("agentId", "react-agent");
        attributes.put("scene", "react_tool_ask");
        attributes.put("step", 1);
        attributes.put("llmCallId", "call-observe");
        return ToolAskRequest.builder()
                .model("gpt-4o-mini")
                .messages(List.of(LlmMessage.builder()
                        .role(LlmMessageRole.USER)
                        .content("hello")
                        .build()))
                .currentStep(1)
                .maxStep(5)
                .attributes(attributes)
                .build();
    }
}
