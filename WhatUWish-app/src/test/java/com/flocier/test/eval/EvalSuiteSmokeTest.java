package com.flocier.test.eval;

import com.flocier.test.eval.loader.EvalCaseLoader;
import com.flocier.test.eval.loader.EvalCaseValidationException;
import com.flocier.test.eval.model.EvalAssertionResult;
import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalLifecycleStatus;
import com.flocier.test.eval.model.EvalRunResult;
import com.flocier.test.eval.model.EvalTrace;
import com.flocier.test.eval.report.EvalReportWriter;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

public class EvalSuiteSmokeTest {
    private static final Path EVALUATION_ROOT = Paths.get("src/test/resources/evaluation");

    @Rule
    public TemporaryFolder temporaryFolder = new TemporaryFolder();

    private final EvalCaseLoader loader = new EvalCaseLoader(EVALUATION_ROOT);

    @Test
    public void allCasesLoadAndValidate() throws Exception {
        List<EvalCase> cases = loader.loadAll();
        assertFalse("evaluation/suites 下至少应有一条用例", cases.isEmpty());
        assertTrue("用例数量应与目录中的 case 文件一致", cases.size() >= 5);
    }

    @Test
    public void caseIdsAreUnique() throws Exception {
        List<EvalCase> cases = loader.loadAll();
        Map<String, Long> counts = cases.stream()
                .collect(Collectors.groupingBy(EvalCase::caseId, Collectors.counting()));
        List<String> duplicates = counts.entrySet().stream()
                .filter(entry -> entry.getValue() > 1)
                .map(Map.Entry::getKey)
                .toList();
        assertTrue("caseId 不能重复: " + duplicates, duplicates.isEmpty());
    }

    @Test
    public void unsupportedAssertionTypeIsRejected() throws Exception {
        Path caseFile = temporaryFolder.newFile("unsupported.case.json").toPath();
        Files.writeString(caseFile, """
                {
                  "schemaVersion": 1,
                  "caseId": "meta.unsupported-assertion",
                  "suite": "meta",
                  "capability": "meta",
                  "priority": "P0",
                  "status": "active",
                  "input": { "messages": ["test"] },
                  "assertions": [ { "type": "does_not_exist" } ]
                }
                """);
        try {
            loader.load(caseFile);
            fail("未注册的断言类型必须被拒绝");
        } catch (EvalCaseValidationException exception) {
            assertTrue(exception.getMessage().contains("未注册的断言类型"));
        }
    }

    @Test
    public void externalCaseWithoutProvenanceIsRejected() throws Exception {
        Path caseFile = temporaryFolder.newFile("external-no-provenance.case.json").toPath();
        Files.writeString(caseFile, """
                {
                  "schemaVersion": 1,
                  "caseId": "external.no-provenance",
                  "suite": "external",
                  "capability": "external",
                  "priority": "P2",
                  "status": "planned",
                  "owner": "eval-window",
                  "input": { "messages": ["test"] },
                  "assertions": [ { "type": "answer_not_contains", "values": ["x"] } ]
                }
                """);
        try {
            loader.load(caseFile);
            fail("external 用例缺少 provenance 必须被拒绝");
        } catch (EvalCaseValidationException exception) {
            assertTrue(exception.getMessage().contains("provenance"));
        }
    }

    @Test
    public void externalCaseWithUnregisteredSourceIsRejected() throws Exception {
        Path caseFile = temporaryFolder.newFile("external-bad-source.case.json").toPath();
        Files.writeString(caseFile, """
                {
                  "schemaVersion": 1,
                  "caseId": "external.bad-source",
                  "suite": "external",
                  "capability": "external",
                  "priority": "P2",
                  "status": "planned",
                  "owner": "eval-window",
                  "input": { "messages": ["test"] },
                  "assertions": [ { "type": "answer_not_contains", "values": ["x"] } ],
                  "provenance": {
                    "source": "not-in-manifest",
                    "license": "MIT",
                    "upstreamId": "case-1",
                    "adaptation": "none"
                  }
                }
                """);
        try {
            loader.load(caseFile);
            fail("provenance.source 未登记必须被拒绝");
        } catch (EvalCaseValidationException exception) {
            assertTrue(exception.getMessage().contains("manifest.json"));
        }
    }

    @Test
    public void externalCaseWithRegisteredSourceLoads() throws Exception {
        Path caseFile = temporaryFolder.newFile("external-ok.case.json").toPath();
        Files.writeString(caseFile, """
                {
                  "schemaVersion": 1,
                  "caseId": "external.registered",
                  "suite": "external",
                  "capability": "external",
                  "priority": "P2",
                  "status": "planned",
                  "owner": "eval-window",
                  "input": { "messages": ["test"] },
                  "assertions": [ { "type": "answer_not_contains", "values": ["x"] } ],
                  "provenance": {
                    "source": "mrag-qrels-format",
                    "license": "Master project internal reference",
                    "upstreamId": "q_001",
                    "adaptation": "format-only"
                  }
                }
                """);
        EvalCase evalCase = loader.load(caseFile);
        assertTrue(evalCase.provenance() != null);
        assertTrue("mrag-qrels-format".equals(evalCase.provenance().source()));
    }

    @Test
    public void multiSessionCaseLoadsWithStableSessionKeys() throws Exception {
        Path caseFile = temporaryFolder.newFile("multi-session.case.json").toPath();
        Files.writeString(caseFile, """
                {
                  "schemaVersion": 1,
                  "caseId": "meta.multi-session",
                  "suite": "meta",
                  "capability": "memory",
                  "priority": "P1",
                  "status": "planned",
                  "input": {
                    "sessions": [
                      { "sessionKey": "alpha", "turns": [ { "messages": ["记住 ORANGE-42"] } ] },
                      { "sessionKey": "beta", "turns": [ { "messages": ["你是否知道 ORANGE-42？"] } ] }
                    ]
                  },
                  "assertions": [ { "type": "run_count_at_least", "min": 2 } ]
                }
                """);

        EvalCase evalCase = loader.load(caseFile);

        assertEquals(2, evalCase.input().sessions().size());
        assertEquals("alpha", evalCase.input().sessions().get(0).sessionKey());
        assertEquals("beta", evalCase.input().sessions().get(1).sessionKey());
    }

    @Test
    public void duplicateSessionKeyIsRejected() throws Exception {
        Path caseFile = temporaryFolder.newFile("duplicate-session.case.json").toPath();
        Files.writeString(caseFile, """
                {
                  "schemaVersion": 1,
                  "caseId": "meta.duplicate-session",
                  "suite": "meta",
                  "capability": "memory",
                  "priority": "P1",
                  "status": "planned",
                  "input": {
                    "sessions": [
                      { "sessionKey": "alpha", "turns": [ { "messages": ["a"] } ] },
                      { "sessionKey": "alpha", "turns": [ { "messages": ["b"] } ] }
                    ]
                  },
                  "assertions": [ { "type": "run_count_at_least", "min": 2 } ]
                }
                """);
        try {
            loader.load(caseFile);
            fail("重复 sessionKey 必须被拒绝");
        } catch (EvalCaseValidationException exception) {
            assertTrue(exception.getMessage().contains("sessionKey 不能重复"));
        }
    }

    @Test
    public void turnsAndSessionsCannotBeCombined() throws Exception {
        Path caseFile = temporaryFolder.newFile("mixed-session.case.json").toPath();
        Files.writeString(caseFile, """
                {
                  "schemaVersion": 1,
                  "caseId": "meta.mixed-session",
                  "suite": "meta",
                  "capability": "memory",
                  "priority": "P1",
                  "status": "planned",
                  "input": {
                    "turns": [ { "messages": ["a"] } ],
                    "sessions": [
                      { "sessionKey": "alpha", "turns": [ { "messages": ["b"] } ] }
                    ]
                  },
                  "assertions": [ { "type": "run_count_at_least", "min": 1 } ]
                }
                """);
        try {
            loader.load(caseFile);
            fail("input.turns 与 input.sessions 不能同时使用");
        } catch (EvalCaseValidationException exception) {
            assertTrue(exception.getMessage().contains("不能同时使用"));
        }
    }

    @Test
    public void reportWriterProducesJsonAndMarkdown() throws Exception {
        EvalTrace trace = new EvalTrace(
                "run-1",
                "session-1",
                "request-1",
                1,
                List.of(),
                List.of(),
                List.of(),
                List.of(),
                "answer",
                10L,
                1L,
                1L
        );
        EvalRunResult result = new EvalRunResult(
                "smoke.report-writer",
                "smoke",
                "report",
                "P0",
                EvalLifecycleStatus.ACTIVE,
                EvalRunResult.Outcome.PASSED,
                List.of(EvalAssertionResult.passed("tool_called", "called", "1", "1")),
                1.0,
                trace,
                null,
                null,
                "env-test",
                "git-test",
                "model-test",
                "prompt-test",
                "suite-test",
                1L,
                2L
        );

        Path output = temporaryFolder.newFolder("report").toPath();
        new EvalReportWriter().write(List.of(result), output);

        assertTrue(Files.exists(output.resolve("results.json")));
        assertTrue(Files.exists(output.resolve("report.md")));
        assertTrue(Files.exists(output.resolve("traces/smoke.report-writer.json")));
        String markdown = Files.readString(output.resolve("report.md"));
        assertTrue(markdown.contains("smoke.report-writer"));
        assertTrue(markdown.contains("## Environment"));
        assertTrue(markdown.contains("Duration:"));
        String json = Files.readString(output.resolve("results.json"));
        assertTrue(json.contains("\"caseId\""));
        assertTrue(json.contains("smoke.report-writer"));
        assertTrue(json.contains("traceRef"));
        assertTrue(json.contains("environmentChecks"));
    }
}
