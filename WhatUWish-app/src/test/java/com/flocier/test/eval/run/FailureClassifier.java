package com.flocier.test.eval.run;

import com.flocier.test.eval.model.EvalAssertionResult;
import com.flocier.test.eval.model.EvalRunResult;

import java.util.List;
import java.util.Set;

/**
 * 把失败结果归入稳定类别，避免报告只写“失败”而无法区分产品、合同、环境和模型方差。
 * 分类只用于报告和趋势，不改变硬断言的通过/失败判定。
 */
public final class FailureClassifier {
    public static final String PRODUCT_DEFECT = "product-defect";
    public static final String CONTRACT_DRIFT = "contract-drift";
    public static final String ENVIRONMENT_MISSING = "environment-missing";
    public static final String MODEL_VARIANCE = "model-variance";
    public static final String CASE_DEFECT = "case-defect";
    public static final String EVAL_ERROR = "eval-error";
    public static final String KNOWN_DEFECT = "known-defect";
    public static final String UNVERIFIED = "unverified";

    private static final Set<String> CONTRACT_ASSERTIONS = Set.of(
            "replay_equals_live",
            "run_completed_artifact_ids_equal",
            "replay_artifact_visibility_equals_live",
            "replay_payload_contract_equals_live",
            "ledger_fact_complete",
            "no_field_leak",
            "artifact_hash_equals",
            "preview_kind"
    );

    private FailureClassifier() {
    }

    public static String classify(EvalRunResult.Outcome outcome, List<EvalAssertionResult> assertions) {
        if (outcome == null) {
            return null;
        }
        return switch (outcome) {
            case ERROR -> EVAL_ERROR;
            case BLOCKED -> ENVIRONMENT_MISSING;
            case EXPECTED_FAIL -> KNOWN_DEFECT;
            case PASSED_WITH_UNVERIFIED -> UNVERIFIED;
            case PASSED, PLANNED, RETIRED -> null;
            case FAILED -> classifyFailure(assertions);
        };
    }

    private static String classifyFailure(List<EvalAssertionResult> assertions) {
        List<EvalAssertionResult> failed = assertions.stream()
                .filter(assertion -> assertion.status() == EvalAssertionResult.Status.FAILED)
                .toList();
        if (failed.isEmpty()) {
            return PRODUCT_DEFECT;
        }
        boolean onlyRubric = failed.stream()
                .allMatch(assertion -> "rubric_score_at_least".equals(assertion.type()));
        if (onlyRubric) {
            return MODEL_VARIANCE;
        }
        boolean contractFailure = failed.stream()
                .anyMatch(assertion -> CONTRACT_ASSERTIONS.contains(assertion.type()));
        if (contractFailure) {
            return CONTRACT_DRIFT;
        }
        boolean assertionSpecError = failed.stream()
                .anyMatch(assertion -> assertion.message() != null
                        && (assertion.message().contains("缺少必填字段")
                        || assertion.message().contains("未注册")
                        || assertion.message().contains("必须是对象")));
        if (assertionSpecError) {
            return CASE_DEFECT;
        }
        return PRODUCT_DEFECT;
    }
}
