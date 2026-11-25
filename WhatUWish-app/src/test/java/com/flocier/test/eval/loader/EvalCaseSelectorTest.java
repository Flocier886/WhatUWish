package com.flocier.test.eval.loader;

import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalLifecycleStatus;
import org.junit.Test;

import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

public class EvalCaseSelectorTest {
    private final List<EvalCase> cases = List.of(
            evalCase("smoke.basic", "smoke", "runtime-basic", "P0", EvalLifecycleStatus.ACTIVE, List.of("smoke", "live")),
            evalCase("smoke.replay", "smoke", "runtime-replay", "P0", EvalLifecycleStatus.EXPECTED_FAIL,
                    List.of("smoke", "replay")),
            evalCase("capability.memory", "capability", "memory", "P1", EvalLifecycleStatus.ACTIVE,
                    List.of("capability", "memory")),
            evalCase("capability.planned", "capability", "cache", "P2", EvalLifecycleStatus.PLANNED,
                    List.of("capability", "cache"))
    );

    @Test
    public void defaultSelectionIncludesRunnableStatusesOnly() {
        EvalCaseSelector selector = new EvalCaseSelector(
                Set.of(), Set.of(), Set.of(), Set.of(), Set.of(), Set.of());

        List<String> selected = selector.select(cases).stream().map(EvalCase::caseId).toList();

        assertEquals(List.of("smoke.basic", "smoke.replay", "capability.memory"), selected);
    }

    @Test
    public void filtersBySuiteCapabilityPriorityAndTag() {
        EvalCaseSelector selector = new EvalCaseSelector(
                Set.of("smoke"),
                Set.of("runtime-replay"),
                Set.of("p0"),
                Set.of(EvalLifecycleStatus.EXPECTED_FAIL),
                Set.of("replay"),
                Set.of()
        );

        assertEquals(List.of("smoke.replay"), selector.select(cases).stream().map(EvalCase::caseId).toList());
    }

    @Test
    public void tagsUseAndSemantics() {
        EvalCaseSelector selector = new EvalCaseSelector(
                Set.of(), Set.of(), Set.of(), Set.of(), Set.of("smoke", "replay"), Set.of());

        assertEquals(List.of("smoke.replay"), selector.select(cases).stream().map(EvalCase::caseId).toList());
        assertFalse(selector.matches(cases.get(0)));
    }

    @Test
    public void explicitPlannedStatusCanBeSelected() {
        EvalCaseSelector selector = new EvalCaseSelector(
                Set.of(), Set.of(), Set.of(), Set.of(EvalLifecycleStatus.PLANNED), Set.of(), Set.of());

        assertTrue(selector.matches(cases.get(3)));
        assertEquals(1, selector.select(cases).size());
    }

    private EvalCase evalCase(
            String caseId,
            String suite,
            String capability,
            String priority,
            EvalLifecycleStatus status,
            List<String> tags
    ) {
        return new EvalCase(
                1,
                caseId,
                caseId,
                suite,
                capability,
                priority,
                status,
                "eval",
                status == EvalLifecycleStatus.EXPECTED_FAIL ? "issue" : null,
                status == EvalLifecycleStatus.EXPECTED_FAIL ? "2026-12-31" : null,
                new EvalCase.EvalInput(List.of("test"), List.of(), List.of()),
                new EvalCase.EvalEnvironment("local", List.of(), "default"),
                new EvalCase.EvalConstraints(List.of(), List.of(), 5, 5, 10_000L),
                List.of(Map.of("type", "max_steps", "max", 5)),
                null,
                1,
                tags
        );
    }
}
