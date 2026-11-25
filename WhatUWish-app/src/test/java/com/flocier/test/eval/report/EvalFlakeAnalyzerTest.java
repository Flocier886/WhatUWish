package com.flocier.test.eval.report;

import com.flocier.test.eval.model.EvalLifecycleStatus;
import com.flocier.test.eval.model.EvalRunResult;
import org.junit.Test;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class EvalFlakeAnalyzerTest {
    @Test
    public void detectsActiveCaseMixedPassAndFail() {
        Map<String, List<EvalRunResult>> attempts = new LinkedHashMap<>();
        attempts.put("smoke.basic", List.of(
                result("smoke.basic", EvalLifecycleStatus.ACTIVE, EvalRunResult.Outcome.PASSED),
                result("smoke.basic", EvalLifecycleStatus.ACTIVE, EvalRunResult.Outcome.FAILED)
        ));

        EvalFlakeAnalyzer.Report report = new EvalFlakeAnalyzer().analyze(attempts);

        assertTrue(report.hasFlake());
        assertEquals(1, report.flakyCases());
        assertEquals(0.5D, report.cases().get(0).passRate(), 0.001D);
    }

    @Test
    public void detectsExpectedFailIntermittentlyPassing() {
        Map<String, List<EvalRunResult>> attempts = new LinkedHashMap<>();
        attempts.put("capability.known", List.of(
                result("capability.known", EvalLifecycleStatus.EXPECTED_FAIL, EvalRunResult.Outcome.EXPECTED_FAIL),
                result("capability.known", EvalLifecycleStatus.EXPECTED_FAIL, EvalRunResult.Outcome.PASSED)
        ));

        EvalFlakeAnalyzer.Report report = new EvalFlakeAnalyzer().analyze(attempts);

        assertTrue(report.hasFlake());
    }

    @Test
    public void stableCaseIsNotFlaky() {
        Map<String, List<EvalRunResult>> attempts = new LinkedHashMap<>();
        attempts.put("smoke.basic", List.of(
                result("smoke.basic", EvalLifecycleStatus.ACTIVE, EvalRunResult.Outcome.PASSED),
                result("smoke.basic", EvalLifecycleStatus.ACTIVE, EvalRunResult.Outcome.PASSED)
        ));

        EvalFlakeAnalyzer.Report report = new EvalFlakeAnalyzer().analyze(attempts);

        assertFalse(report.hasFlake());
        assertEquals(1.0D, report.cases().get(0).passRate(), 0.001D);
    }

    private EvalRunResult result(String caseId, EvalLifecycleStatus lifecycle, EvalRunResult.Outcome outcome) {
        return new EvalRunResult(
                caseId,
                "smoke",
                "runtime",
                "P0",
                lifecycle,
                outcome,
                List.of(),
                null,
                null,
                null,
                null,
                "env",
                "git",
                "model",
                "prompt",
                "v1",
                1L,
                2L
        );
    }
}
