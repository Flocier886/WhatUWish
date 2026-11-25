package com.flocier.test.domain.rag.eval;

import org.junit.Test;

import java.util.List;

import static org.junit.Assert.assertEquals;

public class RagRetrievalEvaluatorTest {

    @Test
    public void computesRecallAndPrecisionAtK() {
        RagRetrievalEvalSample sample = RagRetrievalEvalSample.builder()
                .queryId("q1")
                .query("query")
                .goldChunkIds(List.of("gold-1", "gold-2"))
                .build();

        RagRetrievalEvalCaseResult result = RagRetrievalEvaluator.evaluateCase(
                sample,
                List.of("other", "gold-1", "other", "gold-2", "other")
        );

        assertEquals(1D / 3D, result.getPrecisionAt3(), 0.0001);
        assertEquals(2D / 5D, result.getPrecisionAt5(), 0.0001);
        assertEquals(0.5D, result.getRecallAt3(), 0.0001);
        assertEquals(1D, result.getRecallAt5(), 0.0001);
        assertEquals(2, result.getFirstRelevantRank());
    }

    @Test
    public void precisionIsZeroWhenNothingMatches() {
        RagRetrievalEvalSample sample = RagRetrievalEvalSample.builder()
                .queryId("q1")
                .query("query")
                .goldChunkIds(List.of("gold-1"))
                .build();

        RagRetrievalEvalCaseResult result = RagRetrievalEvaluator.evaluateCase(
                sample,
                List.of("other-1", "other-2", "other-3")
        );

        assertEquals(0D, result.getPrecisionAt3(), 0.0001);
        assertEquals(0D, result.getPrecisionAt5(), 0.0001);
    }
}
