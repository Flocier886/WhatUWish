package com.flocier.test.eval.run;

import com.flocier.test.eval.loader.EvalCaseLoader;
import com.flocier.test.eval.loader.EvalCaseSelector;
import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalLifecycleStatus;
import com.flocier.test.eval.model.EvalRunResult;
import com.flocier.test.eval.report.EvalFlakeAnalyzer;
import com.flocier.test.eval.report.EvalFlakeReportWriter;
import com.flocier.test.eval.report.EvalReportWriter;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 命令行入口。支持按 suite/capability/priority/status/tags/case 选择用例，
 * 支持重复运行并输出 flake 报告。参数既可用 --key value，也可用 --key=value。
 */
public final class EvalRunnerMain {
    private static final String USAGE = """
            Agent Evaluation Runner
              --root <dir>               evaluation 根目录，默认 src/test/resources/evaluation
              --suite <a,b>              suite 过滤
              --capability <a,b>         capability 过滤
              --priority <P0,P1>         priority 过滤
              --status <active,...>      status 过滤；默认 active,expected-fail,blocked
              --tags <a,b>               tags AND 过滤
              --case <id,...>            caseId 精确过滤
              --include-planned          把 planned 加入默认状态集合
              --run-planned              实际执行 planned 用例（用于提升前验证）
              --repeat <n>               全局重复次数；每个 case 再与自身 repeat 取较大值
              --report-dir <dir>         报告目录
              --base-url <url>           Runtime 服务地址
              --agent-id <id>            指定 runtime agent
              --model <name>             记录/过滤用模型名
              --judge                    开启 rubric judge
              --judge-base-url <url>     judge 服务地址
              --judge-model <name>       judge 模型
              --judge-api-key <key>      judge API key
              --write-baseline           写入 baseline
              --list                     只列出选中的用例
              --help                     显示本帮助
            """;

    private EvalRunnerMain() {
    }

    public static void main(String[] args) throws Exception {
        Map<String, String> options = parseArgs(args);
        if (options.containsKey("help")) {
            System.out.println(USAGE);
            return;
        }
        applyOptions(options);

        Path evaluationRoot = Paths.get(System.getProperty("eval.root", "src/test/resources/evaluation"));
        EvalCaseLoader loader = new EvalCaseLoader(evaluationRoot);
        EvalCaseSelector selector = EvalCaseSelector.fromSystemProperties();
        List<EvalCase> cases = selector.select(loader.loadAll());
        System.out.println("selector: " + selector.describe());
        System.out.println("selected cases: " + cases.size());

        if (options.containsKey("list")) {
            for (EvalCase evalCase : cases) {
                System.out.println(evalCase.caseId() + " | " + evalCase.status().jsonValue()
                        + " | " + evalCase.suite() + "/" + evalCase.capability()
                        + " | " + evalCase.priority()
                        + " | repeat=" + evalCase.repeat());
            }
            return;
        }
        if (cases.isEmpty()) {
            System.out.println("no cases selected");
            return;
        }

        RuntimeEvalConfig config = RuntimeEvalConfig.fromSystemProperties();
        RuntimeHttpEvalRunner runner = new RuntimeHttpEvalRunner(config, evaluationRoot);
        int repeat = Integer.getInteger("eval.repeat", 1);
        EvalRepeatExecutor.Result repeated = new EvalRepeatExecutor(runner).run(cases, repeat);

        Path output = Paths.get(System.getProperty("eval.output",
                "target/eval-reports/runtime-" + Instant.now().toEpochMilli()));
        new EvalReportWriter().write(repeated.primaryResults(), output);
        if (repeated.maxAttempts() > 1) {
            for (int index = 0; index < repeated.maxAttempts(); index++) {
                new EvalReportWriter().write(
                        repeated.attempt(index),
                        output.resolve("attempt-" + (index + 1)));
            }
            EvalFlakeAnalyzer.Report flake = new EvalFlakeAnalyzer().analyze(repeated.byCaseId());
            new EvalFlakeReportWriter().write(flake, output);
            System.out.println("flake cases=" + flake.flakyCases() + "/" + flake.cases().size());
        }

        System.out.println("cases=" + repeated.primaryResults().size() + ", report=" + output.toAbsolutePath());
        for (EvalRunResult result : repeated.primaryResults()) {
            System.out.println(result.caseId() + " -> " + result.outcome()
                    + (result.failureCategory() == null ? "" : " [" + result.failureCategory() + "]"));
        }

        if (repeated.primaryResults().stream().anyMatch(EvalRunnerMain::isBlocking)) {
            System.exit(1);
        }
    }

    private static boolean isBlocking(EvalRunResult result) {
        if (result.lifecycle() != EvalLifecycleStatus.ACTIVE) {
            return false;
        }
        return result.outcome() == EvalRunResult.Outcome.FAILED
                || result.outcome() == EvalRunResult.Outcome.ERROR
                || result.outcome() == EvalRunResult.Outcome.BLOCKED;
    }

    private static Map<String, String> parseArgs(String[] args) {
        Map<String, String> options = new LinkedHashMap<>();
        for (int index = 0; index < args.length; index++) {
            String arg = args[index];
            if (arg == null || !arg.startsWith("--")) {
                continue;
            }
            String key = arg.substring(2);
            String value = "true";
            int equals = key.indexOf('=');
            if (equals >= 0) {
                value = key.substring(equals + 1);
                key = key.substring(0, equals);
            } else if (index + 1 < args.length && !args[index + 1].startsWith("--")) {
                value = args[++index];
            }
            options.put(key, value);
        }
        return options;
    }

    private static void applyOptions(Map<String, String> options) {
        Map<String, String> properties = new LinkedHashMap<>();
        copy(options, "root", "eval.root", properties);
        copy(options, "suite", "eval.suite", properties);
        copy(options, "capability", "eval.capability", properties);
        copy(options, "priority", "eval.priority", properties);
        copy(options, "status", "eval.status", properties);
        copy(options, "tags", "eval.tags", properties);
        copy(options, "case", "eval.case", properties);
        copy(options, "repeat", "eval.repeat", properties);
        copy(options, "report-dir", "eval.output", properties);
        copy(options, "base-url", "eval.baseUrl", properties);
        copy(options, "agent-id", "eval.agentId", properties);
        copy(options, "model", "eval.model", properties);
        copy(options, "judge-base-url", "eval.judge.baseUrl", properties);
        copy(options, "judge-model", "eval.judge.model", properties);
        copy(options, "judge-api-key", "eval.judge.apiKey", properties);
        if (options.containsKey("judge")) {
            properties.put("eval.judge.enabled", "true");
        }
        if (options.containsKey("include-planned")) {
            properties.put("eval.includePlanned", "true");
        }
        if (options.containsKey("run-planned")) {
            properties.put("eval.runPlanned", "true");
        }
        if (options.containsKey("write-baseline")) {
            properties.put("eval.writeBaseline", "true");
        }
        properties.forEach(System::setProperty);
    }

    private static void copy(
            Map<String, String> options,
            String option,
            String property,
            Map<String, String> properties
    ) {
        if (options.containsKey(option)) {
            properties.put(property, options.get(option));
        }
    }
}
