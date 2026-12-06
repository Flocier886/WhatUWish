package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.event.LlmStreamDeltaPayload;
import org.junit.Assert;
import org.junit.Test;

/** T-20261206-11 §2：LLM_STREAM_DELTA payload 的受控字段与空白保真。 */
public class LlmStreamDeltaPayloadTest {

    @Test
    public void contentChannelUsesToolAskSceneAndAllowsWhitespace() {
        LlmStreamDeltaPayload payload = new LlmStreamDeltaPayload("inv-1", 2, "content", 1, " ");

        Assert.assertEquals("llm.stream_delta.v1", payload.getSchemaVersion());
        Assert.assertEquals("inv-1", payload.getLlmInvocationId());
        Assert.assertEquals(Integer.valueOf(2), payload.getStepNo());
        Assert.assertEquals("react_tool_ask", payload.getScene());
        Assert.assertEquals("content", payload.getChannel());
        Assert.assertEquals(1, payload.getChunkIndex());
        Assert.assertEquals(" ", payload.getText());
    }

    @Test
    public void reasoningChannelUsesReasoningScene() {
        LlmStreamDeltaPayload payload = new LlmStreamDeltaPayload("inv-1", null, "reasoning", 3, "\n");

        Assert.assertEquals("llm_reasoning", payload.getScene());
        Assert.assertNull(payload.getStepNo());
        Assert.assertEquals("\n", payload.getText());
    }

    @Test
    public void rejectsEmptyTextButKeepsSingleTab() {
        assertRejected(() -> new LlmStreamDeltaPayload("inv-1", 1, "content", 1, ""));
        assertRejected(() -> new LlmStreamDeltaPayload("inv-1", 1, "content", 1, null));
        // 制表符是合法增量，不得被当成空串。
        Assert.assertEquals("\t",
                new LlmStreamDeltaPayload("inv-1", 1, "content", 1, "\t").getText());
    }

    @Test
    public void rejectsUnknownChannel() {
        assertRejected(() -> new LlmStreamDeltaPayload("inv-1", 1, "tool", 1, "x"));
        assertRejected(() -> new LlmStreamDeltaPayload("inv-1", 1, "CONTENT", 1, "x"));
        assertRejected(() -> new LlmStreamDeltaPayload("inv-1", 1, null, 1, "x"));
    }

    @Test
    public void rejectsInvalidChunkIndexAndStep() {
        assertRejected(() -> new LlmStreamDeltaPayload("inv-1", 1, "content", 0, "x"));
        assertRejected(() -> new LlmStreamDeltaPayload("inv-1", 1, "content", -1, "x"));
        assertRejected(() -> new LlmStreamDeltaPayload("inv-1", -1, "content", 1, "x"));
    }

    @Test
    public void rejectsBlankInvocationId() {
        assertRejected(() -> new LlmStreamDeltaPayload(null, 1, "content", 1, "x"));
        assertRejected(() -> new LlmStreamDeltaPayload("  ", 1, "content", 1, "x"));
    }

    @Test
    public void rejectsTextOverLimit() {
        String maximum = "a".repeat(LlmStreamDeltaPayload.MAX_TEXT_LENGTH);
        Assert.assertEquals(LlmStreamDeltaPayload.MAX_TEXT_LENGTH,
                new LlmStreamDeltaPayload("inv-1", 1, "content", 1, maximum).getText().length());
        assertRejected(() -> new LlmStreamDeltaPayload("inv-1", 1, "content", 1, maximum + "b"));
    }

    private void assertRejected(Runnable action) {
        try {
            action.run();
            Assert.fail("非法 payload 必须被拒绝");
        } catch (IllegalArgumentException expected) {
            // expected
        }
    }
}
