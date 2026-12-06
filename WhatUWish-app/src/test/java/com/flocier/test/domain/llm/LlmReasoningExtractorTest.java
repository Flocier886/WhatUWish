package com.flocier.test.domain.llm;

import com.flocier.domain.agent.runtime.llm.LlmReasoningExtractor;
import org.junit.Assert;
import org.junit.Test;

import java.util.Map;

/** T-20261205-07：reasoning 只来自网关事实或 think 段落，不伪造。 */
public class LlmReasoningExtractorTest {

    @Test
    public void shouldPreferGatewayReasoningMetadata() {
        LlmReasoningExtractor.Extraction extraction = LlmReasoningExtractor.extract(
                "先看目录。", Map.of("reasoningContent", "需要先确认工作区文件。"));

        Assert.assertEquals("需要先确认工作区文件。", extraction.reasoning());
        Assert.assertEquals("先看目录。", extraction.text());
    }

    @Test
    public void shouldReadAlternativeGatewayMetadataKeys() {
        Assert.assertEquals("a", LlmReasoningExtractor.extract("x", Map.of("reasoning", "a")).reasoning());
        Assert.assertEquals("b", LlmReasoningExtractor.extract("x", Map.of("thinking", "b")).reasoning());
        Assert.assertEquals("c", LlmReasoningExtractor.extract("x", Map.of("reasoning_content", "c")).reasoning());
    }

    @Test
    public void shouldExtractThinkBlockAndRemoveItFromText() {
        LlmReasoningExtractor.Extraction extraction = LlmReasoningExtractor.extract(
                "<think>先列出文件。</think>我现在开始。", Map.of());

        Assert.assertEquals("先列出文件。", extraction.reasoning());
        Assert.assertEquals("我现在开始。", extraction.text());
    }

    @Test
    public void shouldReturnNoReasoningWhenModelDoesNotProvideIt() {
        LlmReasoningExtractor.Extraction extraction = LlmReasoningExtractor.extract(
                "直接回答。", Map.of());

        Assert.assertNull(extraction.reasoning());
        Assert.assertEquals("直接回答。", extraction.text());
    }

    @Test
    public void shouldIgnoreBlankMetadataReasoning() {
        LlmReasoningExtractor.Extraction extraction = LlmReasoningExtractor.extract(
                "正文", Map.of("reasoningContent", "  "));

        Assert.assertNull(extraction.reasoning());
        Assert.assertEquals("正文", extraction.text());
    }
}
