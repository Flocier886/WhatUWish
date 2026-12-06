package com.flocier.test.domain.ledger;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.ledger.model.entity.LlmInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerFactService;
import com.flocier.domain.agent.ledger.service.LedgerQueryService;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.domain.agent.runtime.event.LlmResponsePayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.llm.LlmMessage;
import com.flocier.domain.agent.runtime.llm.LlmMessageRole;
import com.flocier.domain.agent.runtime.llm.ToolCall;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskRequest;
import com.flocier.domain.agent.runtime.llm.toolask.ToolAskResponse;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryArtifactLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryLlmInvocationLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryRunLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemorySessionLedgerRepository;
import com.flocier.infrastructure.adapter.repository.inmemory.InMemoryToolInvocationLedgerRepository;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** T-20261205-07：逐轮 reasoning/response 事件的顺序、数量和持久化。 */
public class ToolAskNarrativeEventTest {

    private final List<RuntimeEventDraft> published = new ArrayList<>();
    private InMemoryLlmInvocationLedgerRepository llmRepository;
    private LedgerFactService factService;

    @Before
    public void setUp() {
        InMemorySessionLedgerRepository sessionRepository = new InMemorySessionLedgerRepository();
        InMemoryRunLedgerRepository runRepository = new InMemoryRunLedgerRepository();
        llmRepository = new InMemoryLlmInvocationLedgerRepository();
        InMemoryToolInvocationLedgerRepository toolRepository = new InMemoryToolInvocationLedgerRepository();
        InMemoryArtifactLedgerRepository artifactRepository = new InMemoryArtifactLedgerRepository();
        LedgerRecordingService recording = new LedgerRecordingService(sessionRepository, runRepository,
                llmRepository, toolRepository, artifactRepository);
        LedgerQueryService query = new LedgerQueryService(sessionRepository, runRepository,
                llmRepository, toolRepository, artifactRepository);
        factService = new LedgerFactService(recording, query, new RuntimeEventMapper(), published::add);
    }

    @Test
    public void shouldPublishReasoningBeforeResponseWithToolCallCount() {
        LlmInvocationLedgerEntity invocation = factService.recordToolAsk(request(2),
                ToolAskResponse.builder()
                        .completed(false)
                        .thought("先查看工作区文件。")
                        .reasoning("需要先确认目录内容。")
                        .toolCalls(List.of(toolCall("call-1")))
                        .build());

        List<RuntimeEventDraft> llmEvents = llmEvents();
        Assert.assertEquals(2, llmEvents.size());
        Assert.assertEquals(RuntimeEventType.LLM_REASONING, llmEvents.get(0).getEventType());
        LlmResponsePayload reasoning = (LlmResponsePayload) llmEvents.get(0).getPayload();
        Assert.assertEquals("llm_reasoning", reasoning.getScene());
        Assert.assertEquals("需要先确认目录内容。", reasoning.getText());
        Assert.assertEquals(Integer.valueOf(2), reasoning.getStepNo());

        Assert.assertEquals(RuntimeEventType.LLM_RESPONSE, llmEvents.get(1).getEventType());
        LlmResponsePayload response = (LlmResponsePayload) llmEvents.get(1).getPayload();
        Assert.assertEquals("先查看工作区文件。", response.getText());
        Assert.assertEquals(Integer.valueOf(1), response.getToolCallCount());

        JSONObject persisted = JSON.parseObject(llmRepository
                .findByRunId("run-1").get(0).getResponsePayloadJson());
        Assert.assertEquals("需要先确认目录内容。", persisted.getString("reasoning"));
        Assert.assertEquals(Integer.valueOf(1), persisted.getInteger("toolCallCount"));
        Assert.assertNotNull(invocation);
    }

    @Test
    public void shouldNotPublishEmptyResponseForToolOnlyTurn() {
        factService.recordToolAsk(request(3), ToolAskResponse.builder()
                .completed(false)
                .thought(" ")
                .reasoning("先检查目录。")
                .toolCalls(List.of(toolCall("call-2")))
                .build());

        List<RuntimeEventDraft> llmEvents = llmEvents();
        Assert.assertEquals(1, llmEvents.size());
        Assert.assertEquals(RuntimeEventType.LLM_REASONING, llmEvents.get(0).getEventType());
    }

    @Test
    public void shouldPublishFinalResponseWithZeroToolCallCount() {
        factService.recordToolAsk(request(4), ToolAskResponse.builder()
                .completed(true)
                .thought("已完成整理。")
                .toolCalls(List.of())
                .build());

        List<RuntimeEventDraft> llmEvents = llmEvents();
        Assert.assertEquals(1, llmEvents.size());
        LlmResponsePayload response = (LlmResponsePayload) llmEvents.get(0).getPayload();
        Assert.assertEquals(RuntimeEventType.LLM_RESPONSE, llmEvents.get(0).getEventType());
        Assert.assertEquals(Integer.valueOf(0), response.getToolCallCount());
    }

    @Test
    public void shouldNotPublishAnyEmptyLlmEvent() {
        factService.recordToolAsk(request(5), ToolAskResponse.builder()
                .completed(true)
                .thought("")
                .toolCalls(List.of())
                .build());

        Assert.assertTrue(llmEvents().isEmpty());
    }

    private List<RuntimeEventDraft> llmEvents() {
        return published.stream()
                .filter(event -> event.getEventType() == RuntimeEventType.LLM_REASONING
                        || event.getEventType() == RuntimeEventType.LLM_RESPONSE)
                .toList();
    }

    private ToolAskRequest request(int step) {
        Map<String, Object> attributes = new LinkedHashMap<>();
        attributes.put("scene", "react_tool_ask");
        attributes.put("requestId", "req-1");
        attributes.put("sessionId", "session-1");
        attributes.put("traceId", "trace-1");
        attributes.put("runId", "run-1");
        attributes.put("agentId", "agent-1");
        attributes.put("step", step);
        return ToolAskRequest.builder()
                .model("test-model")
                .messages(List.of(LlmMessage.builder().role(LlmMessageRole.USER).content("hello").build()))
                .currentStep(step)
                .maxStep(10)
                .attributes(attributes)
                .build();
    }

    private ToolCall toolCall(String id) {
        return ToolCall.builder().id(id).type("function")
                .function(ToolCall.Function.builder().name("workspace_list").arguments("{}").build())
                .build();
    }
}
