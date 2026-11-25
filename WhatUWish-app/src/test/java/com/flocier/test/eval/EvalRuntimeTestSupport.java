package com.flocier.test.eval;

import com.flocier.test.eval.model.EvalLifecycleStatus;
import com.flocier.test.eval.model.EvalRunResult;
import com.flocier.test.eval.report.EvalFlakeAnalyzer;
import com.flocier.test.eval.report.EvalFlakeReportWriter;
import com.flocier.test.eval.report.EvalReportWriter;
import com.flocier.test.eval.run.EvalRepeatExecutor;

import java.nio.file.Path;
import java.util.List;

import static org.junit.Assert.assertFalse;

final class EvalRuntimeTestSupport {
    private EvalRuntimeTestSupport() {
    }

    static void writeReports(EvalRepeatExecutor.Result repeated, Path output) throws Exception {
        new EvalReportWriter().write(repeated.primaryResults(), output);
        if (repeated.maxAttempts() <= 1) {
            return;
        }
        for (int index = 0; index < repeated.maxAttempts(); index++) {
            new EvalReportWriter().write(
                    repeated.attempt(index),
                    output.resolve("attempt-" + (index + 1)));
        }
        EvalFlakeAnalyzer.Report flake = new EvalFlakeAnalyzer().analyze(repeated.byCaseId());
        new EvalFlakeReportWriter().write(flake, output);
        List<String> activeFlaky = flake.flaky().stream()
                .filter(item -> "active".equals(item.lifecycle()))
                .map(EvalFlakeAnalyzer.CaseFlake::caseId)
                .toList();
        assertFalse("active 用例重复运行不稳定: " + activeFlaky, !activeFlaky.isEmpty());
    }

    static boolean hasActiveFailure(List<EvalRunResult> results) {
        return results.stream().anyMatch(result ->
                result.lifecycle() == EvalLifecycleStatus.ACTIVE
                        && (result.outcome() == EvalRunResult.Outcome.FAILED
                        || result.outcome() == EvalRunResult.Outcome.ERROR
                        || result.outcome() == EvalRunResult.Outcome.BLOCKED));
    }
}
