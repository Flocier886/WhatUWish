package com.flocier.test.domain.rag.eval.external;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

/**
 * MRAG queries.jsonl 的一行。字段名保持上游 snake_case，避免适配层改写数据格式。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record MragQuery(
        @JsonProperty("query_id") String queryId,
        String question,
        @JsonProperty("requires_retrieval") boolean requiresRetrieval
) {
}
