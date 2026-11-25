package com.flocier.test.eval.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.util.List;

@JsonIgnoreProperties(ignoreUnknown = true)
public record EvalRunResult(
        String caseId,
        String suite,
        String capability,
        String priority,
        EvalLifecycleStatus lifecycle,
        Outcome outcome,
        List<EvalAssertionResult> assertions,
        Double qualityScore,
        EvalTrace trace,
        String failureCategory,
        String failureReason,
        String environmentFingerprint,
        String gitSha,
        String model,
        String promptVersion,
        String suiteVersion,
        long startedAt,
        long finishedAt,
        List<String> qualityEvidence,
        String qualityRationale,
        List<EvalEnvironmentCheck> environmentChecks,
        String environmentReason,
        EvalCase.EvalProvenance provenance
) {
    public enum Outcome {
        PASSED,
        PASSED_WITH_UNVERIFIED,
        FAILED,
        EXPECTED_FAIL,
        BLOCKED,
        PLANNED,
        RETIRED,
        ERROR
    }

    public EvalRunResult {
        assertions = assertions == null ? List.of() : List.copyOf(assertions);
        qualityEvidence = qualityEvidence == null ? List.of() : List.copyOf(qualityEvidence);
        environmentChecks = environmentChecks == null ? List.of() : List.copyOf(environmentChecks);
    }

    public EvalRunResult(
            String caseId,
            String suite,
            String capability,
            String priority,
            EvalLifecycleStatus lifecycle,
            Outcome outcome,
            List<EvalAssertionResult> assertions,
            Double qualityScore,
            EvalTrace trace,
            String failureCategory,
            String failureReason,
            String environmentFingerprint,
            String gitSha,
            String model,
            String promptVersion,
            String suiteVersion,
            long startedAt,
            long finishedAt
    ) {
        this(caseId, suite, capability, priority, lifecycle, outcome, assertions, qualityScore, trace,
                failureCategory, failureReason, environmentFingerprint, gitSha, model, promptVersion,
                suiteVersion, startedAt, finishedAt, List.of(), null, List.of(), null, null);
    }

    public EvalRunResult(
            String caseId,
            String suite,
            String capability,
            String priority,
            EvalLifecycleStatus lifecycle,
            Outcome outcome,
            List<EvalAssertionResult> assertions,
            Double qualityScore,
            EvalTrace trace,
            String failureCategory,
            String failureReason,
            String environmentFingerprint,
            String gitSha,
            String model,
            String promptVersion,
            String suiteVersion,
            long startedAt,
            long finishedAt,
            List<String> qualityEvidence,
            String qualityRationale
    ) {
        this(caseId, suite, capability, priority, lifecycle, outcome, assertions, qualityScore, trace,
                failureCategory, failureReason, environmentFingerprint, gitSha, model, promptVersion,
                suiteVersion, startedAt, finishedAt, qualityEvidence, qualityRationale, List.of(), null, null);
    }

    public EvalRunResult(
            String caseId,
            String suite,
            String capability,
            String priority,
            EvalLifecycleStatus lifecycle,
            Outcome outcome,
            List<EvalAssertionResult> assertions,
            Double qualityScore,
            EvalTrace trace,
            String failureCategory,
            String failureReason,
            String environmentFingerprint,
            String gitSha,
            String model,
            String promptVersion,
            String suiteVersion,
            long startedAt,
            long finishedAt,
            List<String> qualityEvidence,
            String qualityRationale,
            List<EvalEnvironmentCheck> environmentChecks,
            String environmentReason
    ) {
        this(caseId, suite, capability, priority, lifecycle, outcome, assertions, qualityScore, trace,
                failureCategory, failureReason, environmentFingerprint, gitSha, model, promptVersion,
                suiteVersion, startedAt, finishedAt, qualityEvidence, qualityRationale,
                environmentChecks, environmentReason, null);
    }

    public boolean hasFailedAssertion() {
        return assertions.stream().anyMatch(assertion -> assertion.status() == EvalAssertionResult.Status.FAILED);
    }
}
