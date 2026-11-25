package com.flocier.test.eval.run;

import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalRunResult;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 按用例的 repeat 字段和全局 repeat 取较大值重复执行。
 * 每个 case 独立重复，允许不同用例有不同的尝试次数，便于长尾用例多跑、快速用例少跑。
 */
public final class EvalRepeatExecutor {
    public record CaseAttempts(EvalCase evalCase, List<EvalRunResult> attempts) {
        public CaseAttempts {
            attempts = attempts == null ? List.of() : List.copyOf(attempts);
        }
    }

    public record Result(List<CaseAttempts> cases) {
        public Result {
            cases = cases == null ? List.of() : List.copyOf(cases);
        }

        public List<EvalRunResult> primaryResults() {
            return cases.stream()
                    .filter(item -> !item.attempts().isEmpty())
                    .map(item -> item.attempts().get(0))
                    .toList();
        }

        public Map<String, List<EvalRunResult>> byCaseId() {
            Map<String, List<EvalRunResult>> results = new LinkedHashMap<>();
            for (CaseAttempts item : cases) {
                results.put(item.evalCase().caseId(), item.attempts());
            }
            return Collections.unmodifiableMap(new LinkedHashMap<>(results));
        }

        public int maxAttempts() {
            return cases.stream().mapToInt(item -> item.attempts().size()).max().orElse(0);
        }

        public List<EvalRunResult> attempt(int index) {
            List<EvalRunResult> results = new ArrayList<>();
            for (CaseAttempts item : cases) {
                if (index < item.attempts().size()) {
                    results.add(item.attempts().get(index));
                }
            }
            return List.copyOf(results);
        }
    }

    private final RuntimeHttpEvalRunner runner;

    public EvalRepeatExecutor(RuntimeHttpEvalRunner runner) {
        this.runner = runner;
    }

    public Result run(List<EvalCase> cases, int globalRepeat) {
        int normalizedRepeat = Math.max(1, globalRepeat);
        List<CaseAttempts> attempts = new ArrayList<>();
        for (EvalCase evalCase : cases) {
            int repeat = Math.max(normalizedRepeat, evalCase.repeat());
            List<EvalRunResult> results = new ArrayList<>(repeat);
            for (int index = 0; index < repeat; index++) {
                results.add(runner.runOne(evalCase));
            }
            attempts.add(new CaseAttempts(evalCase, results));
        }
        return new Result(attempts);
    }
}
