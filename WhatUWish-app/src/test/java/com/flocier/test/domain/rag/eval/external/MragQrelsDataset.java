package com.flocier.test.domain.rag.eval.external;

import java.util.List;

public record MragQrelsDataset(List<MragQuery> queries, List<MragQrel> qrels) {

    public MragQrelsDataset {
        queries = queries == null ? List.of() : List.copyOf(queries);
        qrels = qrels == null ? List.of() : List.copyOf(qrels);
    }

    public List<MragQuery> retrievalQueries() {
        return queries.stream().filter(MragQuery::requiresRetrieval).toList();
    }
}
