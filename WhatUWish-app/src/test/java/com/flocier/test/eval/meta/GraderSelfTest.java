package com.flocier.test.eval.meta;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.test.eval.assertion.EvalAssertionEngine;
import com.flocier.test.eval.model.EvalAssertionResult;
import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalTrace;
import org.junit.Test;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class GraderSelfTest {
    private static final Path SCENARIOS = Paths.get("src/test/resources/evaluation/meta/grader-scenarios.json");

    @Test
    public void knownGoodAndKnownBadScenariosBehaveAsExpected() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        ScenarioFile scenarioFile = mapper.readValue(SCENARIOS.toFile(), ScenarioFile.class);
        EvalAssertionEngine engine = new EvalAssertionEngine(mapper);

        assertFalse("meta 场景不能为空", scenarioFile.scenarios().isEmpty());

        for (Scenario scenario : scenarioFile.scenarios()) {
            List<EvalAssertionResult> results = engine.evaluate(scenario.evalCase(), scenario.trace());
            Set<String> failedTypes = results.stream()
                    .filter(result -> result.status() == EvalAssertionResult.Status.FAILED)
                    .map(EvalAssertionResult::type)
                    .collect(Collectors.toSet());

            if ("PASS".equalsIgnoreCase(scenario.expect().outcome())) {
                assertTrue(scenario.name() + " 不应失败，实际失败断言: " + failedTypes, failedTypes.isEmpty());
                continue;
            }

            assertFalse(scenario.name() + " 应该失败但没有失败", failedTypes.isEmpty());
            for (String expectedType : scenario.expect().failedAssertionTypes()) {
                assertTrue(
                        scenario.name() + " 缺少预期失败断言 " + expectedType + "，实际失败断言: " + failedTypes,
                        failedTypes.contains(expectedType)
                );
            }
        }
    }

    record ScenarioFile(List<Scenario> scenarios) {
    }

    record Scenario(
            String name,
            @JsonProperty("case") EvalCase evalCase,
            EvalTrace trace,
            Expect expect
    ) {
    }

    record Expect(String outcome, List<String> failedAssertionTypes) {
        Expect {
            failedAssertionTypes = failedAssertionTypes == null ? List.of() : List.copyOf(failedAssertionTypes);
        }
    }
}
