package com.flocier.domain.agent.runtime.llm.toolask;

import com.flocier.domain.agent.runtime.event.LlmStreamDeltaPayload;
import com.flocier.domain.agent.runtime.event.RuntimeEventDraft;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.runtime.event.RuntimeEventType;
import com.flocier.domain.agent.runtime.llm.LlmStreamAggregator;
import org.junit.Assert;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

/** T-20261206-11 §5/§7：delta 分帧、节流、双通道计数、空白与代理对边界。 */
public class LlmStreamDeltaPublisherTest {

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
    public void firstDeltaEmitsImmediatelyWithContractFields() {
        publisher.accept(new LlmStreamAggregator.Delta("hello", null));

        Assert.assertEquals(1, drafts.size());
        RuntimeEventDraft draft = drafts.get(0);
        Assert.assertEquals(RuntimeEventType.LLM_STREAM_DELTA, draft.getEventType());
        Assert.assertEquals("session-1", draft.getSessionId());
        Assert.assertEquals("run-1", draft.getRunId());
        Assert.assertEquals("request-1", draft.getRequestId());
        Assert.assertEquals("agent-1", draft.getAgentId());

        LlmStreamDeltaPayload payload = (LlmStreamDeltaPayload) draft.getPayload();
        Assert.assertEquals("llm.stream_delta.v1", payload.getSchemaVersion());
        Assert.assertEquals("inv-1", payload.getLlmInvocationId());
        Assert.assertEquals(Integer.valueOf(2), payload.getStepNo());
        Assert.assertEquals("content", payload.getChannel());
        Assert.assertEquals("react_tool_ask", payload.getScene());
        Assert.assertEquals(1, payload.getChunkIndex());
        Assert.assertEquals("hello", payload.getText());
    }

    @Test
    public void smallDeltaWaitsUntilFlush() {
        publisher.accept(new LlmStreamAggregator.Delta("a", null));
        now = 10;
        publisher.accept(new LlmStreamAggregator.Delta("b", null));

        Assert.assertEquals(1, drafts.size());

        now = 20;
        publisher.flush();

        Assert.assertEquals(2, drafts.size());
        LlmStreamDeltaPayload tail = (LlmStreamDeltaPayload) drafts.get(1).getPayload();
        Assert.assertEquals("b", tail.getText());
        Assert.assertEquals(2, tail.getChunkIndex());
    }

    @Test
    public void charThresholdEmitsWithoutWaitingForTime() {
        publisher.accept(new LlmStreamAggregator.Delta("x", null));
        publisher.accept(new LlmStreamAggregator.Delta("y".repeat(31), null));

        Assert.assertEquals(1, drafts.size());

        publisher.accept(new LlmStreamAggregator.Delta("z", null));

        Assert.assertEquals(2, drafts.size());
        LlmStreamDeltaPayload payload = (LlmStreamDeltaPayload) drafts.get(1).getPayload();
        Assert.assertEquals("y".repeat(31) + "z", payload.getText());
        Assert.assertEquals(2, payload.getChunkIndex());
    }

    @Test
    public void timeThresholdEmitsPendingText() {
        publisher.accept(new LlmStreamAggregator.Delta("a", null));
        now = 79;
        publisher.accept(new LlmStreamAggregator.Delta("b", null));
        Assert.assertEquals(1, drafts.size());

        now = 80;
        publisher.accept(new LlmStreamAggregator.Delta("c", null));

        Assert.assertEquals(2, drafts.size());
        Assert.assertEquals("bc", ((LlmStreamDeltaPayload) drafts.get(1).getPayload()).getText());
    }

    @Test
    public void contentAndReasoningKeepIndependentChunkIndexes() {
        publisher.accept(new LlmStreamAggregator.Delta("c1", "r1"));
        now = 200;
        publisher.accept(new LlmStreamAggregator.Delta("c2", "r2"));

        Assert.assertEquals(4, drafts.size());
        LlmStreamDeltaPayload c1 = (LlmStreamDeltaPayload) drafts.get(0).getPayload();
        LlmStreamDeltaPayload r1 = (LlmStreamDeltaPayload) drafts.get(1).getPayload();
        LlmStreamDeltaPayload c2 = (LlmStreamDeltaPayload) drafts.get(2).getPayload();
        LlmStreamDeltaPayload r2 = (LlmStreamDeltaPayload) drafts.get(3).getPayload();

        Assert.assertEquals("content", c1.getChannel());
        Assert.assertEquals("c1", c1.getText());
        Assert.assertEquals(1, c1.getChunkIndex());
        Assert.assertEquals("reasoning", r1.getChannel());
        Assert.assertEquals("llm_reasoning", r1.getScene());
        Assert.assertEquals(1, r1.getChunkIndex());
        Assert.assertEquals("c2", c2.getText());
        Assert.assertEquals(2, c2.getChunkIndex());
        Assert.assertEquals("r2", r2.getText());
        Assert.assertEquals(2, r2.getChunkIndex());
    }

    @Test
    public void whitespaceOnlyDeltaIsPublished() {
        publisher.accept(new LlmStreamAggregator.Delta(" \n\t", null));

        Assert.assertEquals(1, drafts.size());
        Assert.assertEquals(" \n\t", ((LlmStreamDeltaPayload) drafts.get(0).getPayload()).getText());
    }

    @Test
    public void oversizedTextSplitsAtLimitWithoutBreakingSurrogatePair() {
        String text = "a".repeat(1999) + "😀" + "b";
        publisher.accept(new LlmStreamAggregator.Delta(text, null));

        Assert.assertEquals(2, drafts.size());
        String first = ((LlmStreamDeltaPayload) drafts.get(0).getPayload()).getText();
        String second = ((LlmStreamDeltaPayload) drafts.get(1).getPayload()).getText();

        Assert.assertEquals(1999, first.length());
        Assert.assertEquals("😀b", second);
        Assert.assertEquals(text, first + second);
        Assert.assertFalse(Character.isHighSurrogate(first.charAt(first.length() - 1)));
        Assert.assertFalse(Character.isLowSurrogate(second.charAt(0)));
        Assert.assertEquals(1, ((LlmStreamDeltaPayload) drafts.get(0).getPayload()).getChunkIndex());
        Assert.assertEquals(2, ((LlmStreamDeltaPayload) drafts.get(1).getPayload()).getChunkIndex());
    }

    @Test
    public void splitKeepsWholeTextWhenUnderLimit() {
        Assert.assertEquals(List.of("abc"), LlmStreamDeltaPublisher.split("abc"));
        Assert.assertTrue(LlmStreamDeltaPublisher.split("").isEmpty());
    }

    @Test
    public void incompleteIdentitySkipsPublish() {
        LlmStreamDeltaPublisher noSession = new LlmStreamDeltaPublisher(
                "inv-1", 2, null, "run-1", "request-1", "agent-1", drafts::add);
        noSession.accept(new LlmStreamAggregator.Delta("x", null));
        noSession.flush();

        Assert.assertTrue(drafts.isEmpty());
    }

    @Test
    public void publisherFailureNeverEscapes() {
        RuntimeEventPublisher failing = draft -> {
            throw new IllegalStateException("boom");
        };
        LlmStreamDeltaPublisher failingPublisher = new LlmStreamDeltaPublisher(
                "inv-1", 2, "s", "r", "q", "a", failing);

        failingPublisher.accept(new LlmStreamAggregator.Delta("x", null));
        failingPublisher.flush();
    }
}
