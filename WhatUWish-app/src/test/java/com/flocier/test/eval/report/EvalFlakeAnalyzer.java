package com.flocier.test.eval.report;

import com.flocier.test.eval.model.EvalLifecycleStatus;
import com.flocier.test.eval.model.EvalRunResult;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 重复运行稳定性分析。flaky 的定义是同一用例在多次运行中出现不同的稳定性结果，
 * 包括 active 用例通过/失败混合，以及 expected-fail 用例缺陷复现/未复现混合。
 */
public final class EvalFlakeAnalyzer {
    public record CaseFlake(
            String caseId,
            String lifecycle,
            int attempts,
            List<String> outcomes,
            int passed,
            int failed,
            int expectedFail,
            int blocked,
            int errors,
            double passRate,
            boolean flaky
    ) {
        public CaseFlake {
            outcomes = outcomes == null ? List.of() : List.copyOf(outcomes);
        }
    }

    public record Report(List<CaseFlake> cases, int totalAttempts, int flakyCases) {
        public Report {
            cases = cases == null ? List.of() : List.copyOf(cases);
        }

        public boolean hasFlake() {
            return flakyCases > 0;
        }

        public List<CaseFlake> flaky() {
            return cases.stream().filter(CaseFlake::flaky).toList();
        }
    }

    public Report analyze(Map<String, List<EvalRunResult>> attemptsByCase) {
        List<CaseFlake> cases = new ArrayList<>();
        int totalAttempts = 0;
        for (Map.Entry<String, List<EvalRunResult>> entry : attemptsByCase.entrySet()) {
            List<EvalRunResult> attempts = entry.getValue() == null ? List.of() : entry.getValue();
            if (attempts.isEmpty()) {
                continue;
            }
            totalAttempts += attempts.size();
            int passed = count(attempts, EvalRunResult.Outcome.PASSED);
            int failed = count(attempts, EvalRunResult.Outcome.FAILED);
            int expectedFail = count(attempts, EvalRunResult.Outcome.EXPECTED_FAIL);
            int blocked = count(attempts, EvalRunResult.Outcome.BLOCKED);
            int errors = count(attempts, EvalRunResult.Outcome.ERROR);
            Set<String> stabilityOutcomes = new LinkedHashSet<>();
            for (EvalRunResult attempt : attempts) {
                stabilityOutcomes.add(stability(attempt.outcome()));
            }
            cases.add(new CaseFlake(
                    entry.getKey(),
                    attempts.get(0).lifecycle() == null ? "unknown" : attempts.get(0).lifecycle().jsonValue(),
                    attempts.size(),
                    attempts.stream().map(attempt -> attempt.outcome().name()).toList(),
                    passed,
                    failed,
                    expectedFail,
                    blocked,
                    errors,
                    attempts.isEmpty() ? 0D : (double) passed / attempts.size(),
                    stabilityOutcomes.size() > 1
            ));
        }
        int flaky = (int) cases.stream().filter(CaseFlake::flaky).count();
        return new Report(cases, totalAttempts, flaky);
    }

    private String stability(EvalRunResult.Outcome outcome) {
        return switch (outcome) {
            case PASSED, PASSED_WITH_UNVERIFIED -> "PASS";
            case FAILED, ERROR -> "FAIL";
            case EXPECTED_FAIL -> "EXPECTED_FAIL";
            case BLOCKED -> "BLOCKED";
            case PLANNED -> "PLANNED";
            case RETIRED -> "RETIRED";
        };
    }

    private int count(List<EvalRunResult> attempts, EvalRunResult.Outcome outcome) {
        return (int) attempts.stream().filter(attempt -> attempt.outcome() == outcome).count();
    }
}
