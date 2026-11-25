package com.flocier.config;

import org.junit.Test;
import org.springframework.ai.openai.OpenAiEmbeddingOptions;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

public class AiAgentConfigTest {

    @Test
    public void usesConfiguredEmbeddingModelAndDimensions() {
        OpenAiEmbeddingOptions options = AiAgentConfig.buildEmbeddingOptions("text-embedding-3-small", 1536);

        assertEquals("text-embedding-3-small", options.getModel());
        assertEquals(Integer.valueOf(1536), options.getDimensions());
    }

    @Test
    public void omitsNonPositiveDimensions() {
        OpenAiEmbeddingOptions options = AiAgentConfig.buildEmbeddingOptions("text-embedding-3-small", 0);

        assertEquals("text-embedding-3-small", options.getModel());
        assertNull(options.getDimensions());
    }
}
