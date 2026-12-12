package com.flocier.domain.agent.runtime.llm.toolask;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.event.ToolArgsDeltaPayload;
import com.flocier.domain.agent.runtime.llm.LlmStreamAggregator;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;
import org.springframework.ai.chat.messages.AssistantMessage;
import org.springframework.ai.chat.metadata.ChatGenerationMetadata;
import org.springframework.ai.chat.model.ChatResponse;
import org.springframework.ai.chat.model.Generation;
import reactor.core.publisher.Flux;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * T-20261212-155：live-only TOOL_ARGS_DELTA 的帧契约、去重、脱敏、上限与失败隔离。
 */
public class ToolArgsDeltaPublisherTest {

    private final List<RuntimeEventDraft> drafts = new ArrayList<>();
    private long now;
    private LlmStreamDeltaPublisher publisher;

    @Before
    public void setUp() {
        drafts.clear();
        now = 0;
        publisher = new LlmStreamDeltaPublisher(
                "inv-1", 2, "session-1", "run-1", "request-1", "agent-1",
                drafts::add, () -> now, 80L, 32);
    }

    @Test
    public void toolCallFragmentsPublishWithContractFields() {
        feed(chunk(toolCall("call_abc", "workspace_write", "{\"path\":\"outputs/re")));

        Assert.assertEquals(1, drafts.size());
        RuntimeEventDraft draft = drafts.get(0);
        Assert.assertEquals(RuntimeEventType.TOOL_ARGS_DELTA, draft.getEventType());
        Assert.assertEquals("session-1", draft.getSessionId());
        Assert.assertEquals("run-1", draft.getRunId());
        Assert.assertEquals("request-1", draft.getRequestId());
        Assert.assertEquals("agent-1", draft.getAgentId());

        ToolArgsDeltaPayload payload = (ToolArgsDeltaPayload) draft.getPayload();
        Assert.assertEquals("inv-1", payload.llmInvocationId());
        Assert.assertEquals(Integer.valueOf(2), payload.stepNo());
        Assert.assertEquals("call_abc", payload.toolCallId());
        Assert.assertEquals("workspace_write", payload.toolName());
        Assert.assertEquals("{\"path\":\"outputs/re", payload.argumentsDelta());
        Assert.assertEquals(1, payload.chunkIndex());
    }

    @Test
    public void cumulativeGatewayFragmentsOnlyPublishNewSuffix() {
        feed(
                chunk(toolCall("call-1", "workspace_write", "{\"a\":1}")),
                chunk(toolCall("call-1", "", "{\"a\":1,\"b\":2}")),
                chunk(toolCall("call-1", "", "{\"a\":1,\"b\":2}")));

        List<ToolArgsDeltaPayload> payloads = toolArgsPayloads();
        Assert.assertEquals(2, payloads.size());
        Assert.assertEquals("{\"a\":1}", payloads.get(0).argumentsDelta());
        Assert.assertEquals(",\"b\":2}", payloads.get(1).argumentsDelta());
        Assert.assertEquals(1, payloads.get(0).chunkIndex());
        Assert.assertEquals(2, payloads.get(1).chunkIndex());
    }

    @Test
    public void chunkIndexIsIndependentPerToolCallId() {
        feed(
                chunk(toolCall("call-a", "tool_a", "{\"q\":")),
                chunk(toolCall("call-b", "tool_b", "{}")),
                chunk(toolCall("call-a", "", "1}")),
                chunk(toolCall("call-b", "", "x")));

        List<ToolArgsDeltaPayload> payloads = toolArgsPayloads();
        Assert.assertEquals(4, payloads.size());
        Assert.assertEquals("call-a", payloads.get(0).toolCallId());
        Assert.assertEquals(1, payloads.get(0).chunkIndex());
        Assert.assertEquals("call-b", payloads.get(1).toolCallId());
        Assert.assertEquals(1, payloads.get(1).chunkIndex());
        Assert.assertEquals("call-a", payloads.get(2).toolCallId());
        Assert.assertEquals(2, payloads.get(2).chunkIndex());
        Assert.assertEquals("call-b", payloads.get(3).toolCallId());
        Assert.assertEquals(2, payloads.get(3).chunkIndex());
    }

    @Test
    public void idlessToolCallsAreDropped() {
        publisher.accept(new LlmStreamAggregator.Delta(null, null,
                List.of(new LlmStreamAggregator.ToolCallDelta("", "tool_b", "{}"))));
        publisher.flush();

        Assert.assertTrue(toolArgsPayloads().isEmpty());
    }

    @Test
    public void sensitiveArgumentsAreRedacted() {
        feed(chunk(toolCall("call-1", "workspace_write",
                "{\"apiKey\":\"secret123\",\"authorization\":\"Bearer abcdefgh12345678\","
                        + "\"storageKey\":\"s3/key\",\"note\":\"sk-abcdefgh12345678\"}")));

        List<ToolArgsDeltaPayload> payloads = toolArgsPayloads();
        Assert.assertEquals(1, payloads.size());
        String delta = payloads.get(0).argumentsDelta();
        Assert.assertFalse(delta, delta.contains("secret123"));
        Assert.assertFalse(delta, delta.contains("abcdefgh12345678"));
        Assert.assertFalse(delta, delta.contains("s3/key"));
        Assert.assertFalse(delta, delta.contains("sk-abcdefgh"));
        Assert.assertTrue(delta, delta.contains("[密钥]"));
        Assert.assertTrue(delta, delta.contains("[内部定位]"));
    }

    @Test
    public void oversizedArgumentsSplitAtLimitWithoutBreakingSurrogatePair() {
        String text = "a".repeat(1999) + "😀" + "b";
        feed(chunk(toolCall("call-1", "workspace_write", text)));

        List<ToolArgsDeltaPayload> payloads = toolArgsPayloads();
        Assert.assertEquals(2, payloads.size());
        Assert.assertEquals(1999, payloads.get(0).argumentsDelta().length());
        Assert.assertEquals("😀b", payloads.get(1).argumentsDelta());
        Assert.assertEquals(text, payloads.get(0).argumentsDelta() + payloads.get(1).argumentsDelta());
        Assert.assertFalse(Character.isHighSurrogate(
                payloads.get(0).argumentsDelta().charAt(payloads.get(0).argumentsDelta().length() - 1)));
        Assert.assertFalse(Character.isLowSurrogate(payloads.get(1).argumentsDelta().charAt(0)));
        Assert.assertEquals(1, payloads.get(0).chunkIndex());
        Assert.assertEquals(2, payloads.get(1).chunkIndex());
    }

    @Test
    public void publishFailureDoesNotConsumeChunkIndexAndDoesNotEscape() {
        AtomicInteger failures = new AtomicInteger();
        List<RuntimeEventDraft> accepted = new ArrayList<>();
        RuntimeEventPublisher flaky = draft -> {
            if (failures.getAndIncrement() == 0) {
                throw new IllegalStateException("boom");
            }
            accepted.add(draft);
        };
        LlmStreamDeltaPublisher flakyPublisher = new LlmStreamDeltaPublisher(
                "inv-1", 2, "s", "r", "q", "a", flaky);

        flakyPublisher.accept(toolDelta("call-1", "tool_a", "a"));
        flakyPublisher.accept(toolDelta("call-1", "tool_a", "b"));
        flakyPublisher.accept(toolDelta("call-1", "tool_a", "c"));

        List<ToolArgsDeltaPayload> payloads = accepted.stream()
                .map(RuntimeEventDraft::getPayload)
                .map(ToolArgsDeltaPayload.class::cast)
                .toList();
        Assert.assertEquals(2, payloads.size());
        Assert.assertEquals(1, payloads.get(0).chunkIndex());
        Assert.assertEquals(2, payloads.get(1).chunkIndex());
        Assert.assertEquals("b", payloads.get(0).argumentsDelta());
        Assert.assertEquals("c", payloads.get(1).argumentsDelta());
    }

    @Test
    public void payloadSerializesRequiredWireFields() {
        ToolArgsDeltaPayload payload = new ToolArgsDeltaPayload(
                "llm-1", 2, "call_abc", "workspace_write", "{\"path\":\"outputs/re", 1);

        JSONObject json = JSON.parseObject(JSON.toJSONString(payload));
        Assert.assertEquals("llm-1", json.getString("llmInvocationId"));
        Assert.assertEquals(Integer.valueOf(2), json.getInteger("stepNo"));
        Assert.assertEquals("call_abc", json.getString("toolCallId"));
        Assert.assertEquals("workspace_write", json.getString("toolName"));
        Assert.assertEquals("{\"path\":\"outputs/re", json.getString("argumentsDelta"));
        Assert.assertEquals(Integer.valueOf(1), json.getInteger("chunkIndex"));
    }

    private void feed(ChatResponse... chunks) {
        LlmStreamAggregator.aggregate(Flux.just(chunks), 30, null, publisher::accept);
        publisher.flush();
    }

    private LlmStreamAggregator.Delta toolDelta(String id, String name, String arguments) {
        return new LlmStreamAggregator.Delta(null, null,
                List.of(new LlmStreamAggregator.ToolCallDelta(id, name, arguments)));
    }

    private List<ToolArgsDeltaPayload> toolArgsPayloads() {
        return drafts.stream()
                .filter(draft -> draft.getEventType() == RuntimeEventType.TOOL_ARGS_DELTA)
                .map(RuntimeEventDraft::getPayload)
                .map(ToolArgsDeltaPayload.class::cast)
                .toList();
    }

    private ChatResponse chunk(AssistantMessage.ToolCall toolCall) {
        AssistantMessage message = AssistantMessage.builder()
                .content("")
                .properties(Map.of())
                .toolCalls(toolCall == null ? List.of() : List.of(toolCall))
                .build();
        ChatGenerationMetadata metadata = ChatGenerationMetadata.builder().finishReason("").build();
        return new ChatResponse(List.of(new Generation(message, metadata)));
    }

    private AssistantMessage.ToolCall toolCall(String id, String name, String arguments) {
        return new AssistantMessage.ToolCall(id, "function", name, arguments);
    }
}
