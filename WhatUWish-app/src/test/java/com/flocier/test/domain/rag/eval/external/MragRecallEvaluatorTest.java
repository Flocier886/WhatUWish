package com.flocier.test.domain.rag.eval.external;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class MragRecallEvaluatorTest {

    @Rule
    public TemporaryFolder temporaryFolder = new TemporaryFolder();

    @Test
    public void computesTopKRecallPerQuery() {
        MragQrelsDataset dataset = new MragQrelsDataset(
                List.of(
                        new MragQuery("q1", "question one", true),
                        new MragQuery("q2", "question two", true),
                        new MragQuery("q3", "skipped", false)
                ),
                List.of(
                        new MragQrel("q1", "doc-a", 3),
                        new MragQrel("q2", "doc-b", 3)
                )
        );
        Map<String, List<String>> retrieved = Map.of(
                "q1", List.of("doc-x", "doc-a"),
                "q2", List.of("doc-x", "doc-y", "doc-z", "doc-b")
        );

        MragRecallMetrics metrics = MragRecallEvaluator.evaluate(dataset, retrieved, 2);

        assertEquals(2, metrics.evaluatedQueries());
        assertEquals(2, metrics.matchedQueries());
        assertEquals(0D, metrics.top1(), 0.0001);
        assertEquals(0.5D, metrics.top3(), 0.0001);
        assertEquals(1D, metrics.top5(), 0.0001);
        assertEquals(1D, metrics.top10(), 0.0001);
    }

    @Test
    public void filtersQrelsBelowMinGrade() {
        MragQrelsDataset dataset = new MragQrelsDataset(
                List.of(new MragQuery("q1", "question", true)),
                List.of(
                        new MragQrel("q1", "doc-strong", 3),
                        new MragQrel("q1", "doc-weak", 1)
                )
        );

        MragRecallMetrics strongOnly = MragRecallEvaluator.evaluate(
                dataset, Map.of("q1", List.of("doc-weak")), 2);
        MragRecallMetrics withWeak = MragRecallEvaluator.evaluate(
                dataset, Map.of("q1", List.of("doc-weak")), 1);

        assertEquals(0D, strongOnly.top1(), 0.0001);
        assertEquals(1D, withWeak.top1(), 0.0001);
    }

    @Test
    public void ignoresQueriesWithoutRetrievalRequirement() {
        MragQrelsDataset dataset = new MragQrelsDataset(
                List.of(
                        new MragQuery("q1", "question one", true),
                        new MragQuery("q2", "no retrieval", false)
                ),
                List.of(
                        new MragQrel("q1", "doc-a", 3),
                        new MragQrel("q2", "doc-b", 3)
                )
        );

        MragRecallMetrics metrics = MragRecallEvaluator.evaluate(
                dataset, Map.of("q1", List.of("doc-a"), "q2", List.of("doc-b")), 2);

        assertEquals(1, metrics.evaluatedQueries());
    }

    @Test
    public void loaderRejectsQrelForUnknownQuery() throws Exception {
        Path queries = temporaryFolder.newFile("queries.jsonl").toPath();
        Path qrels = temporaryFolder.newFile("qrels.jsonl").toPath();
        Files.writeString(queries, """
                {"query_id":"q1","question":"question","requires_retrieval":true}
                """);
        Files.writeString(qrels, """
                {"query_id":"missing","canonical_key":"doc-a","grade":3}
                """);

        try {
            new MragQrelsLoader().load(queries, qrels);
            fail("qrel 引用不存在的 query 必须被拒绝");
        } catch (IllegalArgumentException exception) {
            assertTrue(exception.getMessage().contains("不存在的 query_id"));
        }
    }

    @Test
    public void loaderRejectsDuplicateQueryId() throws Exception {
        Path queries = temporaryFolder.newFile("queries.jsonl").toPath();
        Path qrels = temporaryFolder.newFile("qrels.jsonl").toPath();
        Files.writeString(queries, """
                {"query_id":"q1","question":"one","requires_retrieval":true}
                {"query_id":"q1","question":"two","requires_retrieval":true}
                """);
        Files.writeString(qrels, """
                {"query_id":"q1","canonical_key":"doc-a","grade":3}
                """);

        try {
            new MragQrelsLoader().load(queries, qrels);
            fail("重复 query_id 必须被拒绝");
        } catch (IllegalArgumentException exception) {
            assertTrue(exception.getMessage().contains("query_id 重复"));
        }
    }
}
