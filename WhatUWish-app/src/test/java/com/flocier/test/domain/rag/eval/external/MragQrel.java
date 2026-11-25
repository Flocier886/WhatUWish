package com.flocier.test.domain.rag.eval.external;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * MRAG qrels.jsonl 的一行。grade 越大表示证据越关键。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record MragQrel(
        @JsonProperty("query_id") String queryId,
        @JsonProperty("canonical_key") String canonicalKey,
        int grade
) {
}
