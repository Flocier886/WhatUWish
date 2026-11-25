package com.flocier.test.domain.rag.eval.external;

/**
 * MRAG 单阶段 recall 指标。口径与 master metrics.py 一致：每个 query 只要
 * top-k 内出现任一 gold evidence 就算命中。
 */
public record MragRecallMetrics(
        int evaluatedQueries,
        int matchedQueries,
        double top1,
        double top3,
        double top5,
        double top10
) {
    public static MragRecallMetrics empty() {
        return new MragRecallMetrics(0, 0, 0D, 0D, 0D, 0D);
    }
}
