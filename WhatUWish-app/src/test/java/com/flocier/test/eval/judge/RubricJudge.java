package com.flocier.test.eval.judge;

import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalTrace;

import java.util.List;
import java.util.Optional;

public interface RubricJudge {
    Optional<RubricScore> score(EvalCase evalCase, EvalTrace trace);

    static RubricJudge disabled() {
        return (evalCase, trace) -> Optional.empty();
    }

    record RubricScore(double score, List<String> evidence, String rationale) {
        public RubricScore {
            evidence = evidence == null ? List.of() : List.copyOf(evidence);
        }
    }
}
