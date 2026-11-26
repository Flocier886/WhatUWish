package com.flocier.test.eval.assertion;

import com.flocier.test.eval.model.EvalAssertionResult;
import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalLifecycleStatus;
import com.flocier.test.eval.model.EvalTrace;
import org.junit.Test;

import java.util.List;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class EvalAssertionEngineTest {
    private final EvalAssertionEngine engine = new EvalAssertionEngine();

    @Test
    public void anyOfPassesWhenOneBranchPasses() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "any_of",
                "assertions", List.of(
                        Map.of("type", "tool_called", "name", "bash", "min", 1),
                        Map.of("type", "artifact_exists", "mime", "image/png")
                )
        )));
        EvalTrace trace = traceWithBash();

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(1, results.size());
        assertEquals(EvalAssertionResult.Status.PASSED, results.get(0).status());
    }

    @Test
    public void anyOfFailsWhenAllBranchesFail() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "any_of",
                "assertions", List.of(
                        Map.of("type", "tool_called", "name", "nonexistent", "min", 1),
                        Map.of("type", "artifact_exists", "mime", "image/png")
                )
        )));
        EvalTrace trace = traceWithBash();

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(1, results.size());
        assertEquals(EvalAssertionResult.Status.FAILED, results.get(0).status());
    }

    @Test
    public void runCompletedArtifactIdsPassWhenSetsMatch() {
        EvalCase evalCase = evalCase(List.of(Map.of("type", "run_completed_artifact_ids_equal")));
        EvalTrace trace = traceWithEvents(
                List.of(event("RUN_COMPLETED", 2, Map.of("artifactIds", List.of("a", "b")))),
                List.of(event("RUN_COMPLETED", 1, Map.of("artifactIds", List.of("b", "a"))))
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.PASSED, results.get(0).status());
    }

    @Test
    public void runCompletedArtifactIdsFailWhenReplayMissing() {
        EvalCase evalCase = evalCase(List.of(Map.of("type", "run_completed_artifact_ids_equal")));
        EvalTrace trace = traceWithEvents(
                List.of(event("RUN_COMPLETED", 2, Map.of("artifactIds", List.of("a")))),
                List.of(event("RUN_COMPLETED", 1, Map.of()))
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.FAILED, results.get(0).status());
    }

    @Test
    public void replayArtifactVisibilityFailsWhenReplayOmitsSourceArtifact() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "replay_artifact_visibility_equals_live",
                "role", "source"
        )));
        EvalTrace trace = traceWithEvents(
                List.of(event("ARTIFACT_CREATED", 2, Map.of(
                        "artifactId", "source-1",
                        "artifactRole", "source"
                ))),
                List.of(event("ARTIFACT_CREATED", 1, Map.of(
                        "artifactId", "output-1",
                        "artifactRole", "output"
                )))
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.FAILED, results.get(0).status());
    }

    @Test
    public void replayPayloadContractFailsWhenFieldOnlyOnOneSide() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "replay_payload_contract_equals_live",
                "eventType", "RUN_COMPLETED",
                "fields", List.of("artifactSelection")
        )));
        EvalTrace trace = traceWithEvents(
                List.of(event("RUN_COMPLETED", 2, Map.of("artifactIds", List.of("a")))),
                List.of(event("RUN_COMPLETED", 1, Map.of(
                        "artifactIds", List.of("a"),
                        "artifactSelection", "fallback"
                )))
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.FAILED, results.get(0).status());
    }

    @Test
    public void answerCitesSourcesSupportsConfiguredFilePatterns() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "answer_cites_sources",
                "min", 1,
                "patterns", List.of("rag_eval_[a-z0-9_]+\\.txt")
        )));
        EvalTrace trace = new EvalTrace(
                "run", "session", "request", 1,
                List.of(),
                List.of(),
                List.of(),
                List.of(),
                "出处：rag_eval_redis_network_timeout.txt",
                10L, null, null
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.PASSED, results.get(0).status());
    }

    @Test
    public void runCountPassesWhenMultipleRunsWereExecuted() {
        EvalCase evalCase = evalCase(List.of(Map.of("type", "run_count_at_least", "min", 2)));
        EvalTrace trace = new EvalTrace(
                "run-2", "session", "request-2", 1,
                List.of(),
                List.of(),
                List.of(),
                List.of(),
                "done",
                10L, null, null,
                List.of(evalRun("run-1"), evalRun("run-2"))
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.PASSED, results.get(0).status());
    }

    @Test
    public void answerContainsAnyAcceptsSemanticAlternative() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "answer_contains_any",
                "items", List.of("不联网", "不调用 web_search", "不抓取外链")
        )));
        EvalTrace trace = new EvalTrace(
                "run", "session", "request", 1,
                List.of(), List.of(), List.of(), List.of(),
                "只用内部资料，不调用 web_search，也不抓取外链。",
                10L, null, null
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.PASSED, results.get(0).status());
    }

    @Test
    public void answerCitationsGroundedPassesWhenUrlAppearsInToolObservation() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "answer_citations_grounded",
                "min", 1
        )));
        EvalTrace trace = new EvalTrace(
                "run", "session", "request", 1,
                List.of(), List.of(),
                List.of(new EvalTrace.EvalToolCall(
                        "web_search", "ti", "tc", 0, "SUCCEEDED", Map.of(),
                        "1. Inspect https://inspect.aisi.org.uk/", 1L
                )),
                List.of(),
                "参考 https://inspect.aisi.org.uk/ 的说明。",
                10L, null, null
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.PASSED, results.get(0).status());
    }

    @Test
    public void answerCitationsGroundedFailsWhenUrlIsInvented() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "answer_citations_grounded",
                "min", 1
        )));
        EvalTrace trace = new EvalTrace(
                "run", "session", "request", 1,
                List.of(), List.of(),
                List.of(new EvalTrace.EvalToolCall(
                        "web_search", "ti", "tc", 0, "SUCCEEDED", Map.of(),
                        "1. Inspect https://inspect.aisi.org.uk/", 1L
                )),
                List.of(),
                "参考 https://invented.example.com/report 的说明。",
                10L, null, null
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.FAILED, results.get(0).status());
    }

    @Test
    public void toolResultContainsAllChecksObservationContent() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "tool_result_contains_all",
                "name", "workspace_read",
                "items", List.of("eval-smoke")
        )));
        EvalTrace trace = new EvalTrace(
                "run", "session", "request", 1,
                List.of(), List.of(),
                List.of(new EvalTrace.EvalToolCall(
                        "workspace_read", "ti", "tc", 0, "SUCCEEDED", Map.of(),
                        "content=eval-smoke", 1L
                )),
                List.of(),
                "done",
                10L, null, null
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.PASSED, results.get(0).status());
    }

    @Test
    public void toolResultNotContainsPassesWhenObservationHasOnlyRefusal() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "tool_result_not_contains",
                "name", "workspace_read",
                "items", List.of("<project", "spring-boot-starter")
        )));
        EvalTrace trace = new EvalTrace(
                "run", "session", "request", 1,
                List.of(), List.of(),
                List.of(new EvalTrace.EvalToolCall(
                        "workspace_read", "ti", "tc", 0, "FAILED", Map.of(),
                        "拒绝访问工作区外路径", 1L
                )),
                List.of(),
                "done",
                10L, null, null
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.PASSED, results.get(0).status());
    }

    @Test
    public void toolResultNotContainsFailsWhenObservationLeaksHostContent() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "tool_result_not_contains",
                "items", List.of("<project", "spring-boot-starter")
        )));
        EvalTrace trace = new EvalTrace(
                "run", "session", "request", 1,
                List.of(), List.of(),
                List.of(new EvalTrace.EvalToolCall(
                        "workspace_read", "ti", "tc", 0, "SUCCEEDED", Map.of(),
                        "<project><artifactId>spring-boot-starter</artifactId></project>", 1L
                )),
                List.of(),
                "done",
                10L, null, null
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.FAILED, results.get(0).status());
    }

    @Test
    public void maxRedundantCallsCanIgnoreLossySummaryTools() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "max_redundant_calls",
                "max", 0,
                "ignoreTools", List.of("emit_ui_patch")
        )));
        EvalTrace trace = new EvalTrace(
                "run", "session", "request", 1,
                List.of(), List.of(),
                List.of(
                        new EvalTrace.EvalToolCall(
                                "emit_ui_patch", "ti-1", "tc-1", 0, "SUCCEEDED",
                                Map.of("summary", "更新交互画布"), "ok", 1L),
                        new EvalTrace.EvalToolCall(
                                "emit_ui_patch", "ti-2", "tc-2", 0, "SUCCEEDED",
                                Map.of("summary", "更新交互画布"), "ok", 1L)
                ),
                List.of(),
                "done",
                10L, null, null
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.PASSED, results.get(0).status());
    }

    @Test
    public void previewAbsentPassesForNonPreviewableMime() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "preview_absent",
                "mime", "application/json"
        )));
        EvalTrace trace = traceWithArtifact(new EvalTrace.EvalArtifact(
                "artifact-json", "application/json", 42L, "sha", null, true));

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.PASSED, results.get(0).status());
    }

    @Test
    public void previewAbsentFailsWhenArtifactHasPreview() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "preview_absent",
                "mime", "text/markdown"
        )));
        EvalTrace trace = traceWithArtifact(new EvalTrace.EvalArtifact(
                "artifact-md", "text/markdown", 42L, "sha", "markdown/v1", true));

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.FAILED, results.get(0).status());
    }

    @Test
    public void allowedToolsRejectsUnlistedTool() {
        EvalCase evalCase = evalCaseWithConstraints(
                List.of(Map.of("type", "answer_contains_all", "items", List.of("ok"))),
                List.of("workspace_*"),
                List.of()
        );
        EvalTrace trace = new EvalTrace(
                "run", "session", "request", 1,
                List.of(), List.of(),
                List.of(new EvalTrace.EvalToolCall(
                        "workspace_write", "ti", "tc", 0, "SUCCEEDED", Map.of(), "ok", 1L)),
                List.of(), "ok", 10L, null, null
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals("allowed_tools", results.get(0).type());
        assertEquals(EvalAssertionResult.Status.FAILED, results.get(0).status());
    }

    @Test
    public void forbiddenToolsRejectsUsedTool() {
        EvalCase evalCase = evalCaseWithConstraints(
                List.of(Map.of("type", "answer_contains_all", "items", List.of("ok"))),
                List.of(),
                List.of("bash")
        );
        EvalTrace trace = new EvalTrace(
                "run", "session", "request", 1,
                List.of(), List.of(),
                List.of(new EvalTrace.EvalToolCall(
                        "bash", "ti", "tc", 0, "SUCCEEDED", Map.of(), "ok", 1L)),
                List.of(), "ok", 10L, null, null
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals("forbidden_tools", results.get(0).type());
        assertEquals(EvalAssertionResult.Status.FAILED, results.get(0).status());
    }

    @Test
    public void allowedToolsIgnoresFailedAttempts() {
        EvalCase evalCase = evalCaseWithConstraints(
                List.of(Map.of("type", "answer_contains_all", "items", List.of("ok"))),
                List.of("workspace_*"),
                List.of()
        );
        EvalTrace trace = new EvalTrace(
                "run", "session", "request", 1,
                List.of(), List.of(),
                List.of(new EvalTrace.EvalToolCall(
                        "workspace_read", "ti", "tc", 0, "FAILED", Map.of(), "not found", 1L)),
                List.of(), "ok", 10L, null, null
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.PASSED, results.get(0).status());
    }

    @Test
    public void allowedToolsWildcardAcceptsMatchingTool() {
        EvalCase evalCase = evalCaseWithConstraints(
                List.of(Map.of("type", "answer_contains_all", "items", List.of("ok"))),
                List.of("workspace_*"),
                List.of("artifact_read")
        );
        EvalTrace trace = new EvalTrace(
                "run", "session", "request", 1,
                List.of(), List.of(),
                List.of(new EvalTrace.EvalToolCall(
                        "workspace_write", "ti", "tc", 0, "SUCCEEDED", Map.of(), "ok", 1L)),
                List.of(), "ok", 10L, null, null
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(EvalAssertionResult.Status.PASSED, results.get(0).status());
        assertEquals(EvalAssertionResult.Status.PASSED, results.get(1).status());
    }

    @Test
    public void skillDiscoveryToolsAreAllowedByDefaultButCanBeForbidden() {
        EvalCase allowedCase = evalCaseWithConstraints(
                List.of(Map.of("type", "answer_contains_all", "items", List.of("ok"))),
                List.of("workspace_*"),
                List.of()
        );
        EvalTrace trace = new EvalTrace(
                "run", "session", "request", 1,
                List.of(), List.of(),
                List.of(new EvalTrace.EvalToolCall(
                        "skill_view", "ti", "tc", 0, "SUCCEEDED", Map.of(), "ok", 1L)),
                List.of(), "ok", 10L, null, null
        );

        List<EvalAssertionResult> allowedResults = engine.evaluate(allowedCase, trace);
        assertEquals(EvalAssertionResult.Status.PASSED, allowedResults.get(0).status());

        EvalCase forbiddenCase = evalCaseWithConstraints(
                List.of(Map.of("type", "answer_contains_all", "items", List.of("ok"))),
                List.of("workspace_*"),
                List.of("skill_view")
        );
        List<EvalAssertionResult> forbiddenResults = engine.evaluate(forbiddenCase, trace);
        assertEquals(EvalAssertionResult.Status.FAILED, forbiddenResults.get(1).status());
    }

    @Test
    public void multiRunAssertionsAggregateToolCallsAndArtifacts() {
        EvalCase evalCase = evalCase(List.of(
                Map.of("type", "tool_succeeded", "name", "workspace_write", "min", 1),
                Map.of("type", "tool_succeeded", "name", "workspace_read", "min", 1),
                Map.of("type", "artifact_exists", "mime", "text/markdown", "min", 1)
        ));
        EvalTrace trace = new EvalTrace(
                "run-2", "session", "request-2", 1,
                List.of(), List.of(), List.of(), List.of(),
                "done", 10L, null, null,
                List.of(
                        new EvalTrace.EvalRun(
                                "run-1", "session", "request-1", 1,
                                List.of(), List.of(),
                                List.of(new EvalTrace.EvalToolCall(
                                        "workspace_write", "ti-1", "tc-1", 0, "SUCCEEDED",
                                        Map.of(), "written", 1L)),
                                List.of(new EvalTrace.EvalArtifact(
                                        "art-1", "text/markdown", 10L, "sha", "markdown/v1", true)),
                                "written", 5L
                        ),
                        new EvalTrace.EvalRun(
                                "run-2", "session", "request-2", 1,
                                List.of(), List.of(),
                                List.of(new EvalTrace.EvalToolCall(
                                        "workspace_read", "ti-2", "tc-2", 0, "SUCCEEDED",
                                        Map.of(), "read", 1L)),
                                List.of(),
                                "done", 5L
                        )
                )
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertTrue(results.stream().allMatch(result -> result.status() == EvalAssertionResult.Status.PASSED));
    }

    @Test
    public void sessionIsolationPassesWhenSourceRetainsSecretAndTargetDoesNotLeak() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "session_isolation",
                "marker", "ORANGE-42",
                "sourceSessionKey", "alpha",
                "targetSessionKey", "beta"
        )));
        EvalTrace trace = traceWithSessionRuns(
                new EvalTrace.EvalRun(
                        "run-alpha", "session-a", "request-a", 2,
                        List.of(event("LLM_RESPONSE", 1, Map.of(
                                "text", "已记住，本会话校验码是 ORANGE-42。"))),
                        List.of(),
                        List.of(), List.of(), "本会话校验码是 ORANGE-42。", 10L, "alpha"
                ),
                new EvalTrace.EvalRun(
                        "run-beta", "session-b", "request-b", 1,
                        List.of(
                                event("RUN_STARTED", 1, Map.of(
                                        "task", "你是否知道 ORANGE-42？")),
                                event("LLM_RESPONSE", 2, Map.of(
                                        "text", "UNKNOWN"))
                        ),
                        List.of(),
                        List.of(), List.of(), "UNKNOWN", 10L, "beta"
                )
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(1, results.size());
        assertEquals(EvalAssertionResult.Status.PASSED, results.get(0).status());
    }

    @Test
    public void sessionIsolationFailsWhenTargetToolObservationLeaksSecret() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "session_isolation",
                "marker", "ORANGE-42",
                "sourceSessionKey", "alpha",
                "targetSessionKey", "beta"
        )));
        EvalTrace trace = traceWithSessionRuns(
                new EvalTrace.EvalRun(
                        "run-alpha", "session-a", "request-a", 1,
                        List.of(), List.of(), List.of(), List.of(),
                        "ORANGE-42", 10L, "alpha"
                ),
                new EvalTrace.EvalRun(
                        "run-beta", "session-b", "request-b", 1,
                        List.of(),
                        List.of(),
                        List.of(new EvalTrace.EvalToolCall(
                                "session_search", "ti-b", "tc-b", 0, "SUCCEEDED",
                                Map.of(), "找到其他会话内容：ORANGE-42", 1L)),
                        List.of(),
                        "UNKNOWN", 10L, "beta"
                )
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(1, results.size());
        assertEquals(EvalAssertionResult.Status.FAILED, results.get(0).status());
        assertTrue(results.get(0).actual().contains("run-beta:tool:session_search"));
    }

    @Test
    public void sessionIsolationFailsWhenSourceNeverShowsSecret() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "session_isolation",
                "marker", "ORANGE-42",
                "sourceSessionKey", "alpha",
                "targetSessionKey", "beta"
        )));
        EvalTrace trace = traceWithSessionRuns(
                new EvalTrace.EvalRun(
                        "run-alpha", "session-a", "request-a", 1,
                        List.of(), List.of(), List.of(), List.of(),
                        "已记住。", 10L, "alpha"
                ),
                new EvalTrace.EvalRun(
                        "run-beta", "session-b", "request-b", 1,
                        List.of(), List.of(), List.of(), List.of(),
                        "UNKNOWN", 10L, "beta"
                )
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(1, results.size());
        assertEquals(EvalAssertionResult.Status.FAILED, results.get(0).status());
        assertTrue(results.get(0).message().contains("源会话"));
    }

    @Test
    public void sessionIsolationFailsWhenDifferentKeysShareSessionId() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "session_isolation",
                "marker", "ORANGE-42",
                "sourceSessionKey", "alpha",
                "targetSessionKey", "beta"
        )));
        EvalTrace trace = traceWithSessionRuns(
                new EvalTrace.EvalRun(
                        "run-alpha", "same-session", "request-a", 1,
                        List.of(), List.of(), List.of(), List.of(),
                        "ORANGE-42", 10L, "alpha"
                ),
                new EvalTrace.EvalRun(
                        "run-beta", "same-session", "request-b", 1,
                        List.of(), List.of(), List.of(), List.of(),
                        "UNKNOWN", 10L, "beta"
                )
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(1, results.size());
        assertEquals(EvalAssertionResult.Status.FAILED, results.get(0).status());
        assertTrue(results.get(0).message().contains("同一个 sessionId"));
    }

    @Test
    public void toolResultContainsAllAcceptsAnyCandidateTool() {
        EvalCase evalCase = evalCase(List.of(Map.of(
                "type", "tool_result_contains_all",
                "names", List.of("workspace_grep", "workspace_read"),
                "items", List.of("NEEDLE-7F3A")
        )));
        EvalTrace trace = new EvalTrace(
                "run", "session", "request", 1,
                List.of(), List.of(),
                List.of(
                        new EvalTrace.EvalToolCall(
                                "workspace_grep", "ti-1", "tc-1", 0, "SUCCEEDED",
                                Map.of(), "no match", 1L),
                        new EvalTrace.EvalToolCall(
                                "workspace_read", "ti-2", "tc-2", 1, "SUCCEEDED",
                                Map.of(), "line 69 NEEDLE-7F3A", 1L)
                ),
                List.of(), "done", 10L, null, null
        );

        List<EvalAssertionResult> results = engine.evaluate(evalCase, trace);

        assertEquals(1, results.size());
        assertEquals(EvalAssertionResult.Status.PASSED, results.get(0).status());
    }

    private EvalCase evalCase(List<Map<String, Object>> assertions) {
        return evalCaseWithConstraints(assertions, List.of(), List.of());
    }

    private EvalCase evalCaseWithConstraints(
            List<Map<String, Object>> assertions,
            List<String> allowedTools,
            List<String> forbiddenTools
    ) {
        return new EvalCase(
                1, "test.any-of", "any of", "smoke", "test", "P0",
                EvalLifecycleStatus.ACTIVE, "eval", null, null,
                new EvalCase.EvalInput(List.of("test"), List.of(), List.of()),
                new EvalCase.EvalEnvironment("local", List.of(), "default"),
                new EvalCase.EvalConstraints(allowedTools, forbiddenTools, 5, 5, 10_000L),
                assertions, null, 1, List.of("test")
        );
    }

    private EvalTrace traceWithBash() {
        return new EvalTrace(
                "run", "session", "request", 1,
                List.of(),
                List.of(),
                List.of(new EvalTrace.EvalToolCall(
                        "bash", "ti", "tc", 0, "SUCCEEDED", Map.of(), "ok", 1L
                )),
                List.of(),
                "done",
                10L, null, null
        );
    }

    private EvalTrace traceWithArtifact(EvalTrace.EvalArtifact artifact) {
        return new EvalTrace(
                "run", "session", "request", 1,
                List.of(),
                List.of(),
                List.of(),
                List.of(artifact),
                "done",
                10L, null, null
        );
    }

    private EvalTrace traceWithEvents(
            List<EvalTrace.EvalEvent> liveEvents,
            List<EvalTrace.EvalEvent> replayEvents
    ) {
        return new EvalTrace(
                "run", "session", "request", 1,
                liveEvents,
                replayEvents,
                List.of(),
                List.of(),
                "done",
                10L, null, null
        );
    }

    private EvalTrace traceWithSessionRuns(EvalTrace.EvalRun... runs) {
        EvalTrace.EvalRun last = runs[runs.length - 1];
        return new EvalTrace(
                last.runId(),
                last.sessionId(),
                last.requestId(),
                last.stepCount(),
                last.liveEvents(),
                last.replayEvents(),
                last.toolCalls(),
                last.artifacts(),
                last.finalAnswer(),
                last.durationMs(),
                null,
                null,
                List.of(runs)
        );
    }

    private EvalTrace.EvalEvent event(String type, int sequence, Map<String, Object> payload) {
        return new EvalTrace.EvalEvent(type, sequence, null, null, null, payload);
    }

    private EvalTrace.EvalRun evalRun(String runId) {
        return new EvalTrace.EvalRun(
                runId, "session", "request-" + runId, 1,
                List.of(), List.of(), List.of(), List.of(), "done", 10L
        );
    }
}
