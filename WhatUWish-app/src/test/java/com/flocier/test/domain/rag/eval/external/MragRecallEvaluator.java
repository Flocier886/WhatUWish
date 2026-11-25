package com.flocier.test.domain.rag.eval.external;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 按 MRAG 口径计算单阶段 recall。评测只消费公开的 query/qrel/retrieved 数据。
 */
public final class MragRecallEvaluator {

    private MragRecallEvaluator() {
    }

    public static MragRecallMetrics evaluate(
            MragQrelsDataset dataset,
            Map<String, List<String>> retrievedByQuery,
            int minRecallGrade
    ) {
        Map<String, Set<String>> goldByQuery = new HashMap<>();
        for (MragQrel qrel : dataset.qrels()) {
            if (qrel.grade() < minRecallGrade) {
                continue;
            }
            goldByQuery.computeIfAbsent(qrel.queryId(), key -> new HashSet<>()).add(qrel.canonicalKey());
        }

        List<MragQuery> eligibleQueries = dataset.retrievalQueries().stream()
                .filter(query -> goldByQuery.containsKey(query.queryId()))
                .toList();
        if (eligibleQueries.isEmpty()) {
            return MragRecallMetrics.empty();
        }

        int matchedAt1 = 0;
        int matchedAt3 = 0;
        int matchedAt5 = 0;
        int matchedAt10 = 0;
        for (MragQuery query : eligibleQueries) {
            Set<String> gold = goldByQuery.get(query.queryId());
            List<String> ranked = retrievedByQuery.getOrDefault(query.queryId(), List.of());
            if (containsAny(ranked, gold, 1)) {
                matchedAt1++;
            }
            if (containsAny(ranked, gold, 3)) {
                matchedAt3++;
            }
            if (containsAny(ranked, gold, 5)) {
                matchedAt5++;
            }
            if (containsAny(ranked, gold, 10)) {
                matchedAt10++;
            }
        }

        int evaluated = eligibleQueries.size();
        return new MragRecallMetrics(
                evaluated,
                matchedAt10,
                ratio(matchedAt1, evaluated),
                ratio(matchedAt3, evaluated),
                ratio(matchedAt5, evaluated),
                ratio(matchedAt10, evaluated)
        );
    }

    public static String toMarkdown(String stageName, MragRecallMetrics metrics) {
        return "## " + stageName + "\n\n"
                + "| metric | value |\n"
                + "| --- | ---: |\n"
                + "| evaluatedQueries | " + metrics.evaluatedQueries() + " |\n"
                + "| matchedQueries | " + metrics.matchedQueries() + " |\n"
                + "| Recall@1 | " + percent(metrics.top1()) + " |\n"
                + "| Recall@3 | " + percent(metrics.top3()) + " |\n"
                + "| Recall@5 | " + percent(metrics.top5()) + " |\n"
                + "| Recall@10 | " + percent(metrics.top10()) + " |\n";
    }

    private static boolean containsAny(List<String> ranked, Set<String> gold, int k) {
        int limit = Math.min(k, ranked.size());
        for (int i = 0; i < limit; i++) {
            if (gold.contains(ranked.get(i))) {
                return true;
            }
        }
        return false;
    }

    private static double ratio(int numerator, int denominator) {
        return denominator == 0 ? 0D : (double) numerator / denominator;
    }

    private static String percent(double value) {
        return String.format(Locale.ROOT, "%.2f%%", value * 100D);
    }
}
