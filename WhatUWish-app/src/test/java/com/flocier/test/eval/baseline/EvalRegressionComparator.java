package com.flocier.test.eval.baseline;

import com.flocier.test.eval.model.EvalRunResult;

import java.util.ArrayList;
import java.util.List;

public final class EvalRegressionComparator {
    public enum Severity {
        INFO,
        WARNING,
        REGRESSION
    }

    public record Finding(String caseId, Severity severity, String message) {
    }

    public record Report(List<Finding> findings) {
        public Report {
            findings = findings == null ? List.of() : List.copyOf(findings);
        }

        public boolean hasRegression() {
            return findings.stream().anyMatch(finding -> finding.severity() == Severity.REGRESSION);
        }

        public long count(Severity severity) {
            return findings.stream().filter(finding -> finding.severity() == severity).count();
        }
    }

    public Report compare(EvalBaseline baseline, List<EvalRunResult> current) {
        List<Finding> findings = new ArrayList<>();
        for (EvalRunResult result : current) {
            EvalBaseline.CaseBaseline previous = baseline.cases().get(result.caseId());
            if (previous == null) {
                findings.add(new Finding(result.caseId(), Severity.INFO, "新增用例，无 baseline"));
                continue;
            }

            boolean wasPass = isPass(previous.outcome());
            boolean nowPass = isPass(result.outcome().name());
            if ("active".equals(previous.lifecycle()) && wasPass && !nowPass) {
                findings.add(new Finding(result.caseId(), Severity.REGRESSION,
                        "active 用例从 " + previous.outcome() + " 变为 " + result.outcome()
                                + (result.failureReason() == null ? "" : "：" + result.failureReason())));
            } else if ("expected-fail".equals(previous.lifecycle())
                    && "EXPECTED_FAIL".equals(previous.outcome())
                    && result.outcome() == EvalRunResult.Outcome.PASSED) {
                findings.add(new Finding(result.caseId(), Severity.INFO,
                        "expected-fail 用例已通过，可考虑转为 active"));
            } else if ("active".equals(previous.lifecycle())
                    && wasPass
                    && result.outcome() == EvalRunResult.Outcome.EXPECTED_FAIL) {
                findings.add(new Finding(result.caseId(), Severity.WARNING,
                        "active 用例被改为 expected-fail，请确认是否有意"));
            }

            if (previous.qualityScore() != null && result.qualityScore() != null
                    && previous.qualityScore() - result.qualityScore() > 0.1D) {
                findings.add(new Finding(result.caseId(), Severity.WARNING,
                        "质量分下降 " + previous.qualityScore() + " -> " + result.qualityScore()));
            }
        }
        return new Report(findings);
    }

    private boolean isPass(String outcome) {
        return "PASSED".equals(outcome) || "PASSED_WITH_UNVERIFIED".equals(outcome);
    }
}
