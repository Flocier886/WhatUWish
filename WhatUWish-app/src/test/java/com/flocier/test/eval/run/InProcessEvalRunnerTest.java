package com.flocier.test.eval.run;

import com.flocier.test.eval.loader.EvalCaseLoader;
import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalRunResult;
import com.flocier.test.eval.model.EvalTrace;
import org.junit.After;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

/**
 * OM-15 / KI-EVAL-005：InProcessEvalRunner 支持 E0/E1（不依赖外部模型）并复用 Spring 上下文。
 */
public class InProcessEvalRunnerTest {

    @Rule
    public TemporaryFolder temporaryFolder = new TemporaryFolder();

    private AnnotationConfigApplicationContext springContext;

    @After
    public void closeSpringContext() {
        if (springContext != null) {
            springContext.close();
        }
    }

    @Test
    public void e0CaseRunsInProcessWithoutSpringOrExternalModel() throws Exception {
        EvalCase evalCase = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.e0-pass",
                  "suite": "offline",
                  "capability": "contract",
                  "priority": "P0",
                  "status": "active",
                  "input": { "messages": ["ping"] },
                  "environment": { "profile": "e0", "requires": [] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["pong"] } ]
                }
                """);
        AtomicReference<InProcessEvalRunner.ExecutionScope> capturedScope = new AtomicReference<>();

        InProcessEvalRunner runner = new InProcessEvalRunner((item, scope) -> {
            capturedScope.set(scope);
            return trace("pong");
        });
        EvalRunResult result = runner.runOne(evalCase);

        assertEquals(result.failureReason(), EvalRunResult.Outcome.PASSED, result.outcome());
        assertEquals(InProcessEvalRunner.Level.E0, capturedScope.get().level());
        assertNull("E0 不应暴露 Spring 上下文", capturedScope.get().applicationContext());
        assertEquals("none", result.model());
        assertEquals("in-process|e0", result.environmentFingerprint());
        assertTrue(result.assertions().stream()
                .allMatch(assertion -> assertion.status().name().equals("PASSED")));
        assertTrue(result.environmentChecks().stream()
                .anyMatch(check -> "in-process-e0".equals(check.name())));
        assertNull(result.failureCategory());
    }

    @Test
    public void e1CaseReusesInjectedSpringTestContext() throws Exception {
        FakeInProcessRuntime runtime = new FakeInProcessRuntime("from-spring-context");
        springContext = new AnnotationConfigApplicationContext();
        springContext.registerBean(FakeInProcessRuntime.class, () -> runtime);
        springContext.refresh();

        EvalCase first = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.e1-first",
                  "suite": "offline",
                  "capability": "spring",
                  "priority": "P0",
                  "status": "active",
                  "input": { "messages": ["first"] },
                  "environment": { "profile": "e1", "requires": ["spring"] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["from-spring-context"] } ]
                }
                """);
        EvalCase second = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.e1-second",
                  "suite": "offline",
                  "capability": "spring",
                  "priority": "P1",
                  "status": "active",
                  "input": { "messages": ["second"] },
                  "environment": { "profile": "spring", "requires": [] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["from-spring-context"] } ]
                }
                """);
        AtomicReference<Object> firstContext = new AtomicReference<>();
        AtomicReference<Object> secondContext = new AtomicReference<>();

        InProcessEvalRunner runner = new InProcessEvalRunner(
                (item, scope) -> {
                    assertEquals(InProcessEvalRunner.Level.E1, scope.level());
                    if ("offline.e1-first".equals(item.caseId())) {
                        firstContext.set(scope.applicationContext());
                    } else {
                        secondContext.set(scope.applicationContext());
                    }
                    FakeInProcessRuntime bean = scope.bean(FakeInProcessRuntime.class);
                    bean.invoked();
                    return trace(bean.answer());
                },
                springContext);

        List<EvalRunResult> results = runner.run(List.of(first, second));

        assertEquals(2, results.size());
        for (EvalRunResult result : results) {
            assertEquals(result.failureReason(), EvalRunResult.Outcome.PASSED, result.outcome());
            assertEquals("in-process|e1", result.environmentFingerprint());
            assertTrue(result.environmentChecks().stream()
                    .anyMatch(check -> "spring-context".equals(check.name())
                            && check.status().name().equals("PASSED")));
        }
        assertTrue("两次 E1 执行必须复用同一个 Spring 上下文",
                firstContext.get() == springContext && secondContext.get() == springContext);
        assertEquals(2, runtime.invocations());
    }

    @Test
    public void e1CaseWithoutSpringContextIsBlockedNotPassed() throws Exception {
        EvalCase evalCase = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.e1-no-context",
                  "suite": "offline",
                  "capability": "spring",
                  "priority": "P0",
                  "status": "active",
                  "input": { "messages": ["ping"] },
                  "environment": { "profile": "e1", "requires": ["spring"] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["pong"] } ]
                }
                """);
        AtomicInteger invocations = new AtomicInteger();
        InProcessEvalRunner runner = new InProcessEvalRunner((item, scope) -> {
            invocations.incrementAndGet();
            return trace("pong");
        });

        EvalRunResult result = runner.runOne(evalCase);

        assertEquals(EvalRunResult.Outcome.BLOCKED, result.outcome());
        assertEquals(InProcessEvalRunner.SPRING_CONTEXT_MISSING, result.environmentReason());
        assertEquals("environment-missing", result.failureCategory());
        assertEquals(0, invocations.get());
        assertTrue(result.environmentChecks().stream()
                .anyMatch(check -> "spring-context".equals(check.name())
                        && check.status().name().equals("FAILED")));
    }

    @Test
    public void externalDependencyCaseIsBlockedWithExplicitReason() throws Exception {
        EvalCase evalCase = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.external-required",
                  "suite": "offline",
                  "capability": "runtime",
                  "priority": "P0",
                  "status": "active",
                  "input": { "messages": ["ping"] },
                  "environment": { "profile": "e0", "requires": ["model", "mysql"] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["pong"] } ]
                }
                """);
        AtomicInteger invocations = new AtomicInteger();
        InProcessEvalRunner runner = new InProcessEvalRunner((item, scope) -> {
            invocations.incrementAndGet();
            return trace("pong");
        });

        EvalRunResult result = runner.runOne(evalCase);

        assertEquals(EvalRunResult.Outcome.BLOCKED, result.outcome());
        assertTrue(result.environmentReason(),
                result.environmentReason().contains(InProcessEvalRunner.EXTERNAL_REQUIREMENT_PREFIX));
        assertTrue(result.environmentReason().contains("model"));
        assertEquals(0, invocations.get());
    }

    @Test
    public void localProfileWithExternalModelIsNotInProcessEligible() throws Exception {
        EvalCase evalCase = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.local-live",
                  "suite": "smoke",
                  "capability": "runtime",
                  "priority": "P0",
                  "status": "active",
                  "input": { "messages": ["ping"] },
                  "environment": { "profile": "local", "requires": ["model"] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["pong"] } ]
                }
                """);

        assertTrue(InProcessEvalRunner.levelOf(evalCase).isEmpty());
        assertEquals(EvalRunResult.Outcome.BLOCKED, new InProcessEvalRunner((c, s) -> trace("pong"))
                .runOne(evalCase).outcome());
    }

    @Test
    public void plannedCaseSkipsUnlessRunPlannedEnabled() throws Exception {
        EvalCase evalCase = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.planned",
                  "suite": "offline",
                  "capability": "contract",
                  "priority": "P1",
                  "status": "planned",
                  "input": { "messages": ["ping"] },
                  "environment": { "profile": "e0", "requires": [] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["pong"] } ]
                }
                """);
        AtomicInteger invocations = new AtomicInteger();
        InProcessEvalRunner.CaseExecutor executor = (item, scope) -> {
            invocations.incrementAndGet();
            return trace("pong");
        };

        EvalRunResult skipped = new InProcessEvalRunner(executor).runOne(evalCase);
        assertEquals(EvalRunResult.Outcome.PLANNED, skipped.outcome());
        assertEquals("planned", skipped.failureReason());
        assertEquals(0, invocations.get());

        EvalRunResult executed = new InProcessEvalRunner(
                new com.fasterxml.jackson.databind.ObjectMapper(),
                temporaryFolder.getRoot().toPath(),
                executor,
                null,
                true).runOne(evalCase);
        assertEquals(EvalRunResult.Outcome.PASSED, executed.outcome());
        assertEquals(1, invocations.get());
    }

    @Test
    public void retiredCaseIsRetiredWithoutExecution() throws Exception {
        EvalCase evalCase = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.retired",
                  "suite": "offline",
                  "capability": "contract",
                  "priority": "P2",
                  "status": "retired",
                  "input": { "messages": ["ping"] },
                  "environment": { "profile": "e0", "requires": [] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["pong"] } ]
                }
                """);
        AtomicInteger invocations = new AtomicInteger();
        EvalRunResult result = new InProcessEvalRunner((item, scope) -> {
            invocations.incrementAndGet();
            return trace("pong");
        }).runOne(evalCase);

        assertEquals(EvalRunResult.Outcome.RETIRED, result.outcome());
        assertEquals("retired", result.failureReason());
        assertEquals(0, invocations.get());
    }

    @Test
    public void failedAssertionMarksFailedAndExpectedFailMapsToExpectedFail() throws Exception {
        EvalCase active = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.assertion-fail",
                  "suite": "offline",
                  "capability": "contract",
                  "priority": "P1",
                  "status": "active",
                  "input": { "messages": ["ping"] },
                  "environment": { "profile": "e0", "requires": [] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["pong"] } ]
                }
                """);
        EvalCase expectedFail = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.expected-fail",
                  "suite": "offline",
                  "capability": "contract",
                  "priority": "P1",
                  "status": "expected-fail",
                  "owner": "eval",
                  "issueRef": "KI-EVAL-005",
                  "expiresAt": "2026-12-31",
                  "input": { "messages": ["ping"] },
                  "environment": { "profile": "e0", "requires": [] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["pong"] } ]
                }
                """);

        InProcessEvalRunner runner = new InProcessEvalRunner((item, scope) -> trace("wrong"));
        EvalRunResult activeResult = runner.runOne(active);
        EvalRunResult expectedResult = runner.runOne(expectedFail);

        assertEquals(EvalRunResult.Outcome.FAILED, activeResult.outcome());
        assertNotNull(activeResult.failureReason());
        assertTrue(activeResult.failureReason().contains("answer_contains_all"));
        assertEquals(EvalRunResult.Outcome.EXPECTED_FAIL, expectedResult.outcome());
        assertEquals("known-defect", expectedResult.failureCategory());
    }

    @Test
    public void missingExecutorAndExceptionAreErrorsNotPassed() throws Exception {
        EvalCase evalCase = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.error-path",
                  "suite": "offline",
                  "capability": "contract",
                  "priority": "P1",
                  "status": "active",
                  "input": { "messages": ["ping"] },
                  "environment": { "profile": "e0", "requires": [] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["pong"] } ]
                }
                """);

        EvalRunResult missing = new InProcessEvalRunner(null).runOne(evalCase);
        assertEquals(EvalRunResult.Outcome.ERROR, missing.outcome());
        assertEquals(InProcessEvalRunner.HANDLER_MISSING, missing.failureReason());
        assertEquals("eval-error", missing.failureCategory());

        EvalRunResult thrown = new InProcessEvalRunner((item, scope) -> {
            throw new IllegalStateException("boom");
        }).runOne(evalCase);
        assertEquals(EvalRunResult.Outcome.ERROR, thrown.outcome());
        assertEquals("eval-error", thrown.failureCategory());
        assertTrue(thrown.failureReason().contains("boom"));

        EvalRunResult nullTrace = new InProcessEvalRunner((item, scope) -> null).runOne(evalCase);
        assertEquals(EvalRunResult.Outcome.ERROR, nullTrace.outcome());
        assertEquals(InProcessEvalRunner.NULL_TRACE, nullTrace.failureReason());
    }

    @Test
    public void e0BeanAccessIsRejectedByScope() throws Exception {
        EvalCase evalCase = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.e0-no-bean",
                  "suite": "offline",
                  "capability": "contract",
                  "priority": "P1",
                  "status": "active",
                  "input": { "messages": ["ping"] },
                  "environment": { "profile": "e0", "requires": [] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["pong"] } ]
                }
                """);

        EvalRunResult result = new InProcessEvalRunner((item, scope) -> {
            scope.bean(FakeInProcessRuntime.class);
            return trace("pong");
        }).runOne(evalCase);

        assertEquals(EvalRunResult.Outcome.ERROR, result.outcome());
        assertTrue(result.failureReason(), result.failureReason().contains("仅 E1"));
    }

    @Test
    public void e0LevelParsingRejectsMismatchedProfileAndRequirements() throws Exception {
        EvalCase e0 = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.level-e0",
                  "suite": "offline",
                  "capability": "contract",
                  "priority": "P2",
                  "status": "active",
                  "input": { "messages": ["ping"] },
                  "environment": { "profile": "offline", "requires": [] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["pong"] } ]
                }
                """);
        EvalCase e1 = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.level-e1",
                  "suite": "offline",
                  "capability": "spring",
                  "priority": "P2",
                  "status": "active",
                  "input": { "messages": ["ping"] },
                  "environment": { "profile": "spring-context", "requires": ["spring-context"] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["pong"] } ]
                }
                """);
        EvalCase invalid = load("""
                {
                  "schemaVersion": 1,
                  "caseId": "offline.level-invalid",
                  "suite": "offline",
                  "capability": "contract",
                  "priority": "P2",
                  "status": "active",
                  "input": { "messages": ["ping"] },
                  "environment": { "profile": "e0", "requires": ["spring"] },
                  "assertions": [ { "type": "answer_contains_all", "items": ["pong"] } ]
                }
                """);

        assertEquals(Optional.of(InProcessEvalRunner.Level.E0), InProcessEvalRunner.levelOf(e0));
        assertEquals(Optional.of(InProcessEvalRunner.Level.E1), InProcessEvalRunner.levelOf(e1));
        assertTrue(InProcessEvalRunner.levelOf(invalid).isEmpty());
        assertFalse(InProcessEvalRunner.levelOf(e0).isEmpty());
    }

    private EvalCase load(String json) throws Exception {
        Path file = temporaryFolder.newFile().toPath();
        Files.writeString(file, json);
        return new EvalCaseLoader(temporaryFolder.getRoot().toPath()).load(file);
    }

    private static EvalTrace trace(String finalAnswer) {
        return new EvalTrace(
                "run-in-process",
                "session-in-process",
                "request-in-process",
                1,
                List.of(),
                List.of(),
                List.of(),
                List.of(),
                finalAnswer,
                1L,
                null,
                null
        );
    }

    public static class FakeInProcessRuntime {
        private final String answer;
        private final AtomicInteger invocations = new AtomicInteger();

        public FakeInProcessRuntime(String answer) {
            this.answer = answer;
        }

        public String answer() {
            return answer;
        }

        public void invoked() {
            invocations.incrementAndGet();
        }

        public int invocations() {
            return invocations.get();
        }
    }
}
