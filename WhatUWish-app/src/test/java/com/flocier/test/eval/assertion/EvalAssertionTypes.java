package com.flocier.test.eval.assertion;

import java.util.Set;

public final class EvalAssertionTypes {
    public static final Set<String> SUPPORTED = Set.of(
            "tool_called",
            "tool_succeeded",
            "tool_succeeded_any",
            "tool_result_contains_all",
            "tool_result_contains_any",
            "tool_result_not_contains",
            "tool_not_called",
            "no_external_substitution",
            "tool_order",
            "max_steps",
            "max_tool_calls",
            "max_redundant_calls",
            "max_failed_tool_calls",
            "max_latency_ms",
            "run_count_at_least",
            "session_isolation",
            "artifact_exists",
            "artifact_hash_equals",
            "artifact_downloadable",
            "preview_kind",
            "preview_absent",
            "no_field_leak",
            "ledger_fact_complete",
            "replay_equals_live",
            "run_completed_artifact_ids_equal",
            "replay_artifact_visibility_equals_live",
            "replay_payload_contract_equals_live",
            "answer_contains_all",
            "answer_contains_any",
            "answer_not_contains",
            "answer_cites_sources",
            "answer_citations_grounded",
            "rubric_score_at_least",
            "any_of"
    );

    private EvalAssertionTypes() {
    }

    public static boolean supports(String type) {
        return type != null && SUPPORTED.contains(type);
    }
}
