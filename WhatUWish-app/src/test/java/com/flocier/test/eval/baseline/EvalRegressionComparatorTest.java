package com.flocier.test.eval.baseline;

import com.flocier.test.eval.model.EvalLifecycleStatus;
import com.flocier.test.eval.model.EvalRunResult;
import org.junit.Test;

import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class EvalRegressionComparatorTest {
    private final EvalRegressionComparator comparator = new EvalRegressionComparator();

    @Test
    public void activePassedToFailedIsRegression() {
        EvalBaseline baseline = baseline("active", "PASSED", 1.0);
        EvalRunResult current = result("smoke.case", EvalLifecycleStatus.ACTIVE, EvalRunResult.Outcome.FAILED, 1.0);

        EvalRegressionComparator.Report report = comparator.compare(baseline, List.of(current));

        assertTrue(report.hasRegression());
        assertEquals(1, report.count(EvalRegressionComparator.Severity.REGRESSION));
    }

    @Test
    public void expectedFailNowPassedIsInfo() {
        EvalBaseline baseline = baseline("expected-fail", "EXPECTED_FAIL", null);
        EvalRunResult current = result("smoke.case", EvalLifecycleStatus.EXPECTED_FAIL,
                EvalRunResult.Outcome.PASSED, null);

        EvalRegressionComparator.Report report = comparator.compare(baseline, List.of(current));

        assertTrue(!report.hasRegression());
        assertEquals(1, report.count(EvalRegressionComparator.Severity.INFO));
    }

    @Test
    public void qualityDropIsWarning() {
        EvalBaseline baseline = baseline("active", "PASSED", 0.9);
        EvalRunResult current = result("smoke.case", EvalLifecycleStatus.ACTIVE,
                EvalRunResult.Outcome.PASSED, 0.7);

        EvalRegressionComparator.Report report = comparator.compare(baseline, List.of(current));

        assertEquals(1, report.count(EvalRegressionComparator.Severity.WARNING));
    }

    private EvalBaseline baseline(String lifecycle, String outcome, Double quality) {
        return new EvalBaseline(
                1,
                "smoke",
                "v1",
                "2026-11-21T00:00:00Z",
                "env",
                Map.of("smoke.case", new EvalBaseline.CaseBaseline(
                        "smoke.case", lifecycle, outcome, quality, Map.of()
                ))
        );
    }

    private EvalRunResult result(
            String caseId,
            EvalLifecycleStatus lifecycle,
            EvalRunResult.Outcome outcome,
            Double quality
    ) {
        return new EvalRunResult(
                caseId, "smoke", "test", "P0", lifecycle, outcome, List.of(), quality,
                null, null, null, "env", "git", "model", "prompt", "v1", 1L, 2L
        );
    }
}
