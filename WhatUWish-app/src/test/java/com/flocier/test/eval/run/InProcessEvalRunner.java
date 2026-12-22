package com.flocier.test.eval.run;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.test.eval.assertion.EvalAssertionEngine;
import com.flocier.test.eval.model.EvalAssertionResult;
import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalEnvironmentCheck;
import com.flocier.test.eval.model.EvalLifecycleStatus;
import com.flocier.test.eval.model.EvalRunResult;
import com.flocier.test.eval.model.EvalTrace;
import org.springframework.context.ApplicationContext;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;

/**
 * JVM 进程内评测 runner（OM-15 / KI-EVAL-005）。
 *
 * <p>支持 E0/E1 两类用例，不依赖外部模型或网络：</p>
 * <ul>
 *   <li><b>E0</b>：{@code environment.profile} 为 {@code e0}/{@code offline}/{@code in-process-e0}，
 *       且 {@code environment.requires} 为空；纯 JVM 执行，不需要 Spring 上下文。</li>
 *   <li><b>E1</b>：{@code environment.profile} 为 {@code e1}/{@code spring}/{@code spring-context}/{@code in-process-e1}，
 *       {@code environment.requires} 为空或仅含 {@code spring}/{@code spring-context}；复用注入的
 *        {@link ApplicationContext}，无外部模型调用。缺少 Spring 上下文时返回 {@code BLOCKED}。</li>
 * </ul>
 *
 * <p>因此带外部依赖（model/mysql/minio/python/redis/rag/browser 等）的用例不会在本 runner 内假装通过，
 * 而是返回 {@code BLOCKED}，交由真实环境 runner 执行。执行结果仍复用
 * {@link EvalAssertionEngine} 与 {@link FailureClassifier}，与 HTTP runner 保持同一断言/报告语义。</p>
 */
public final class InProcessEvalRunner {

    public static final String SPRING_CONTEXT_MISSING = "spring-context-missing";
    public static final String HANDLER_MISSING = "in-process-handler-missing";
    public static final String NULL_TRACE = "in-process-handler-returned-null-trace";
    public static final String EXTERNAL_REQUIREMENT_PREFIX = "in-process-unsupported-environment:";

    private static final Set<String> E0_PROFILES = Set.of("e0", "offline", "in-process-e0");
    private static final Set<String> E1_PROFILES = Set.of(
            "e1", "spring", "spring-context", "in-process-e1");
    private static final Set<String> SPRING_REQUIREMENTS = Set.of("spring", "spring-context");

    /** 进程内用例执行层级。 */
    public enum Level {
        E0,
        E1
    }

    /** 进程内执行器可见的受控上下文；E1 才暴露复用中的 Spring 上下文。 */
    public record ExecutionScope(Level level, ApplicationContext applicationContext, Path evaluationRoot) {
        public ExecutionScope {
            if (level == null) {
                throw new IllegalArgumentException("level 不能为空");
            }
        }

        /** E1 用例从复用的 Spring 上下文中解析 bean；E0 调用视为违规配置。 */
        public <T> T bean(Class<T> type) {
            if (level != Level.E1 || applicationContext == null) {
                throw new IllegalStateException("仅 E1 可将 Spring 上下文用于 bean 解析");
            }
            if (type == null) {
                throw new IllegalArgumentException("bean 类型不能为空");
            }
            return applicationContext.getBean(type);
        }
    }

    /** 无外部模型/网络依赖的用例执行函数，返回与 HTTP runner 同结构的轨迹。 */
    @FunctionalInterface
    public interface CaseExecutor {
        EvalTrace execute(EvalCase evalCase, ExecutionScope scope) throws Exception;
    }

    private final ObjectMapper mapper;
    private final Path evaluationRoot;
    private final CaseExecutor executor;
    private final ApplicationContext applicationContext;
    private final boolean runPlanned;
    private final String suiteVersion;
    private final String gitSha;
    private final EvalAssertionEngine assertionEngine;

    public InProcessEvalRunner(CaseExecutor executor) {
        this(new ObjectMapper(), Paths.get("src/test/resources/evaluation"), executor, null, false);
    }

    public InProcessEvalRunner(CaseExecutor executor, ApplicationContext applicationContext) {
        this(new ObjectMapper(), Paths.get("src/test/resources/evaluation"), executor, applicationContext, false);
    }

    public InProcessEvalRunner(
            ObjectMapper mapper,
            Path evaluationRoot,
            CaseExecutor executor,
            ApplicationContext applicationContext,
            boolean runPlanned
    ) {
        this.mapper = mapper == null ? new ObjectMapper() : mapper;
        this.evaluationRoot = evaluationRoot == null
                ? Paths.get("src/test/resources/evaluation").toAbsolutePath().normalize()
                : evaluationRoot.toAbsolutePath().normalize();
        this.executor = executor;
        this.applicationContext = applicationContext;
        this.runPlanned = runPlanned;
        this.suiteVersion = System.getProperty("eval.suiteVersion", "v1");
        this.gitSha = System.getProperty("eval.gitSha",
                System.getenv().getOrDefault("GIT_SHA", "unknown"));
        this.assertionEngine = new EvalAssertionEngine(this.mapper);
    }

    public List<EvalRunResult> run(List<EvalCase> cases) {
        List<EvalRunResult> results = new ArrayList<>();
        if (cases == null) {
            return List.of();
        }
        for (EvalCase evalCase : cases) {
            if (evalCase != null) {
                results.add(runOne(evalCase));
            }
        }
        return List.copyOf(results);
    }

    public EvalRunResult runOne(EvalCase evalCase) {
        long startedAt = System.currentTimeMillis();
        if (evalCase.status() == EvalLifecycleStatus.PLANNED && !runPlanned) {
            return withoutTrace(evalCase, EvalRunResult.Outcome.PLANNED, "planned",
                    startedAt, null, List.of());
        }
        if (evalCase.status() == EvalLifecycleStatus.RETIRED) {
            return withoutTrace(evalCase, EvalRunResult.Outcome.RETIRED, "retired",
                    startedAt, null, List.of());
        }

        Optional<Level> level = levelOf(evalCase);
        if (level.isEmpty()) {
            return withoutTrace(evalCase, EvalRunResult.Outcome.BLOCKED,
                    EXTERNAL_REQUIREMENT_PREFIX + describeEnvironment(evalCase),
                    startedAt, null, List.of(new EvalEnvironmentCheck(
                            "in-process-level",
                            EvalEnvironmentCheck.Status.FAILED,
                            "仅支持 E0/E1（无外部依赖）用例: " + describeEnvironment(evalCase))));
        }

        Level resolvedLevel = level.get();
        List<EvalEnvironmentCheck> environmentChecks = environmentChecks(evalCase, resolvedLevel);
        if (resolvedLevel == Level.E1 && applicationContext == null) {
            return withoutTrace(evalCase, EvalRunResult.Outcome.BLOCKED, SPRING_CONTEXT_MISSING,
                    startedAt, resolvedLevel, environmentChecks);
        }
        if (executor == null) {
            return withoutTrace(evalCase, EvalRunResult.Outcome.ERROR, HANDLER_MISSING,
                    startedAt, resolvedLevel, environmentChecks);
        }

        try {
            ExecutionScope scope = new ExecutionScope(
                    resolvedLevel,
                    resolvedLevel == Level.E1 ? applicationContext : null,
                    evaluationRoot);
            EvalTrace trace = executor.execute(evalCase, scope);
            if (trace == null) {
                return withoutTrace(evalCase, EvalRunResult.Outcome.ERROR, NULL_TRACE,
                        startedAt, resolvedLevel, environmentChecks);
            }
            List<EvalAssertionResult> assertions = assertionEngine.evaluate(evalCase, trace, null);
            EvalRunResult.Outcome outcome = outcomeOf(evalCase, assertions);
            String failureCategory = FailureClassifier.classify(outcome, assertions);
            String failureReason = outcome == EvalRunResult.Outcome.FAILED
                    ? firstFailure(assertions)
                    : null;
            return result(evalCase, outcome, assertions, trace, failureCategory, failureReason,
                    startedAt, resolvedLevel, environmentChecks, null);
        } catch (Exception exception) {
            return withoutTrace(evalCase, EvalRunResult.Outcome.ERROR,
                    exception.getClass().getSimpleName() + ": " + exception.getMessage(),
                    startedAt, resolvedLevel, environmentChecks);
        }
    }

    /** 公开层级解析，便于用例筛选与测试断言；外部依赖/未知 profile 返回空。 */
    public static Optional<Level> levelOf(EvalCase evalCase) {
        if (evalCase == null || evalCase.environment() == null) {
            return Optional.empty();
        }
        String profile = evalCase.environment().profile() == null
                ? ""
                : evalCase.environment().profile().trim().toLowerCase(Locale.ROOT);
        List<String> requires = evalCase.environment().requires().stream()
                .filter(item -> item != null && !item.isBlank())
                .map(item -> item.trim().toLowerCase(Locale.ROOT))
                .toList();
        boolean onlySpringRequirements = requires.stream().allMatch(SPRING_REQUIREMENTS::contains);
        if (E0_PROFILES.contains(profile)) {
            return requires.isEmpty() ? Optional.of(Level.E0) : Optional.empty();
        }
        if (E1_PROFILES.contains(profile)) {
            return onlySpringRequirements ? Optional.of(Level.E1) : Optional.empty();
        }
        return Optional.empty();
    }

    private static String describeEnvironment(EvalCase evalCase) {
        if (evalCase == null) {
            return "case=null";
        }
        EvalCase.EvalEnvironment environment = evalCase.environment();
        if (environment == null) {
            return "profile=null, requires=[]";
        }
        return "profile=" + environment.profile() + ", requires=" + environment.requires();
    }

    private List<EvalEnvironmentCheck> environmentChecks(EvalCase evalCase, Level level) {
        List<EvalEnvironmentCheck> checks = new ArrayList<>();
        checks.add(new EvalEnvironmentCheck(
                "in-process-" + level.name().toLowerCase(Locale.ROOT),
                EvalEnvironmentCheck.Status.PASSED,
                level == Level.E0
                        ? "纯 JVM 合同执行，无 Spring/外部模型依赖"
                        : "复用 Spring 测试上下文，无外部模型依赖"));
        boolean requiresSpring = evalCase.environment().requires().stream()
                .filter(item -> item != null)
                .map(item -> item.trim().toLowerCase(Locale.ROOT))
                .anyMatch(SPRING_REQUIREMENTS::contains);
        if (level == Level.E1 || requiresSpring) {
            checks.add(new EvalEnvironmentCheck(
                    "spring-context",
                    applicationContext == null
                            ? EvalEnvironmentCheck.Status.FAILED
                            : EvalEnvironmentCheck.Status.PASSED,
                    applicationContext == null
                            ? "未提供可复用 Spring ApplicationContext"
                            : "复用调用方注入的 Spring ApplicationContext"));
        }
        return List.copyOf(checks);
    }

    private EvalRunResult.Outcome outcomeOf(EvalCase evalCase, List<EvalAssertionResult> assertions) {
        boolean failed = assertions.stream()
                .anyMatch(assertion -> assertion.status() == EvalAssertionResult.Status.FAILED);
        boolean unverified = assertions.stream()
                .anyMatch(assertion -> assertion.status() == EvalAssertionResult.Status.UNVERIFIED);
        if (failed && evalCase.status() == EvalLifecycleStatus.EXPECTED_FAIL) {
            return EvalRunResult.Outcome.EXPECTED_FAIL;
        }
        if (failed) {
            return EvalRunResult.Outcome.FAILED;
        }
        if (unverified) {
            return EvalRunResult.Outcome.PASSED_WITH_UNVERIFIED;
        }
        return EvalRunResult.Outcome.PASSED;
    }

    private EvalRunResult result(
            EvalCase evalCase,
            EvalRunResult.Outcome outcome,
            List<EvalAssertionResult> assertions,
            EvalTrace trace,
            String failureCategory,
            String failureReason,
            long startedAt,
            Level level,
            List<EvalEnvironmentCheck> environmentChecks,
            String environmentReason
    ) {
        String fingerprint = "in-process|" + (level == null ? "unsupported" : level.name().toLowerCase(Locale.ROOT));
        return new EvalRunResult(
                evalCase.caseId(),
                evalCase.suite(),
                evalCase.capability(),
                evalCase.priority(),
                evalCase.status(),
                outcome,
                assertions,
                null,
                trace,
                failureCategory,
                failureReason,
                fingerprint,
                gitSha,
                "none",
                "in-process",
                suiteVersion,
                startedAt,
                System.currentTimeMillis(),
                List.of(),
                null,
                environmentChecks,
                environmentReason,
                evalCase.provenance()
        );
    }

    private EvalRunResult withoutTrace(
            EvalCase evalCase,
            EvalRunResult.Outcome outcome,
            String reason,
            long startedAt,
            Level level,
            List<EvalEnvironmentCheck> environmentChecks
    ) {
        return result(evalCase, outcome, List.of(), null,
                FailureClassifier.classify(outcome, List.of()),
                reason, startedAt, level, environmentChecks, reason);
    }

    private String firstFailure(List<EvalAssertionResult> assertions) {
        return assertions.stream()
                .filter(assertion -> assertion.status() == EvalAssertionResult.Status.FAILED)
                .findFirst()
                .map(assertion -> assertion.type() + ": " + assertion.message())
                .orElse(null);
    }
}
