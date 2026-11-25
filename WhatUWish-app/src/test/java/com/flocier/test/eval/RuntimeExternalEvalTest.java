package com.flocier.test.eval;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.test.eval.baseline.EvalBaseline;
import com.flocier.test.eval.baseline.EvalBaselineWriter;
import com.flocier.test.eval.baseline.EvalRegressionComparator;
import com.flocier.test.eval.baseline.EvalRegressionReportWriter;
import com.flocier.test.eval.loader.EvalCaseLoader;
import com.flocier.test.eval.loader.EvalCaseSelector;
import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalRunResult;
import com.flocier.test.eval.run.EvalRepeatExecutor;
import com.flocier.test.eval.run.RuntimeEvalConfig;
import com.flocier.test.eval.run.RuntimeHttpEvalRunner;
import org.junit.Assume;
import org.junit.BeforeClass;
import org.junit.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;

/**
 * 外部评测资产专用入口。与 smoke/capability 分开报告和 baseline，
 * 避免上游资产问题污染本站核心套件结论。
 */
public class RuntimeExternalEvalTest {

    @BeforeClass
    public static void optIn() {
        Assume.assumeTrue("真实外部评测需显式开启 -Deval.runtime.live=true",
                Boolean.getBoolean("eval.runtime.live"));
    }

    @Test
    public void runExternalCases() throws Exception {
        Path evaluationRoot = Paths.get("src/test/resources/evaluation");
        EvalCaseLoader loader = new EvalCaseLoader(evaluationRoot);
        List<EvalCase> cases = EvalCaseSelector.fromSystemProperties().select(loader.loadAll()).stream()
                .filter(evalCase -> "external".equals(evalCase.suite()))
                .toList();
        Assume.assumeFalse("没有 external 用例", cases.isEmpty());

        RuntimeHttpEvalRunner runner = new RuntimeHttpEvalRunner(
                RuntimeEvalConfig.fromSystemProperties(), evaluationRoot);
        EvalRepeatExecutor.Result repeated = new EvalRepeatExecutor(runner)
                .run(cases, Integer.getInteger("eval.repeat", 1));
        List<EvalRunResult> results = repeated.primaryResults();
        Path output = Paths.get(System.getProperty("eval.output", "target/eval-reports/runtime-external"));
        EvalRuntimeTestSupport.writeReports(repeated, output);

        for (EvalRunResult result : results) {
            assertNotEquals(result.caseId() + " 运行错误: " + result.failureReason(),
                    EvalRunResult.Outcome.ERROR, result.outcome());
            assertNotEquals(result.caseId() + " 断言失败: " + result.failureReason(),
                    EvalRunResult.Outcome.FAILED, result.outcome());
        }
        assertFalse(results.isEmpty());
        List<String> activeBlocked = results.stream()
                .filter(result -> result.lifecycle() == com.flocier.test.eval.model.EvalLifecycleStatus.ACTIVE)
                .filter(result -> result.outcome() == EvalRunResult.Outcome.BLOCKED)
                .map(EvalRunResult::caseId)
                .toList();
        assertFalse("active external 用例被环境阻塞: " + activeBlocked, !activeBlocked.isEmpty());

        Path baselineDir = evaluationRoot.resolve("baselines");
        Path baselineFile = baselineDir.resolve("external.json");
        boolean activeFailure = EvalRuntimeTestSupport.hasActiveFailure(results);
        if (Boolean.getBoolean("eval.writeBaseline")) {
            if (activeFailure) {
                System.out.println("skip baseline write: active failure detected");
            } else {
                new EvalBaselineWriter().write("external", results, baselineDir);
            }
        } else if (Files.exists(baselineFile)) {
            EvalBaseline baseline = new ObjectMapper().readValue(baselineFile.toFile(), EvalBaseline.class);
            EvalRegressionComparator.Report regression = new EvalRegressionComparator().compare(baseline, results);
            new EvalRegressionReportWriter().write(regression, output);
            assertFalse("发现外部评测回归: " + regression.findings(), regression.hasRegression());
        }
    }
}
