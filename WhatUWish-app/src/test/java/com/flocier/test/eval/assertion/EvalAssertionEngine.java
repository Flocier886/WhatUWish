package com.flocier.test.eval.assertion;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.test.eval.model.EvalAssertionResult;
import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalTrace;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class EvalAssertionEngine {
    private static final Pattern CITATION = Pattern.compile("\\[\\d+\\]|https?://\\S+");
    private static final Pattern URL = Pattern.compile("https?://[^\\s<>\"'）)]+");
    private static final Set<String> REPLAYABLE_EVENT_TYPES = Set.of(
            "LLM_RESPONSE",
            "TOOL_STARTED",
            "TOOL_RESULT",
            "ARTIFACT_CREATED",
            "RUN_COMPLETED",
            "RUN_FAILED",
            "RUN_WAITING_USER_INPUT"
    );
    /**
     * 技能发现是跨切面的运行时基础设施，不计入用例的 allowedTools 白名单。
     * 需要禁止时仍可通过 forbiddenTools 显式声明。
     */
    private static final Set<String> INFRASTRUCTURE_TOOLS = Set.of("skill_view", "skills_search");

    private final ObjectMapper mapper;

    public EvalAssertionEngine() {
        this(new ObjectMapper());
    }

    public EvalAssertionEngine(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public List<EvalAssertionResult> evaluate(EvalCase evalCase, EvalTrace trace) {
        return evaluate(evalCase, trace, null);
    }

    public List<EvalAssertionResult> evaluate(EvalCase evalCase, EvalTrace trace, Double qualityScore) {
        EvalTrace effectiveTrace = effectiveTrace(trace);
        List<EvalAssertionResult> results = new ArrayList<>();
        results.addAll(evaluateConstraints(evalCase.constraints(), effectiveTrace));
        for (Map<String, Object> spec : evalCase.assertions()) {
            results.add(evaluateSpec(spec, effectiveTrace, qualityScore));
        }
        return List.copyOf(results);
    }

    /**
     * 多 Run 用例的顶层 trace 只保留最后一轮；断言需要看到全部 Run 的工具调用、
     * Artifact 和事件。这里生成一个聚合视图，同时保留 runs[] 供报告使用。
     */
    private EvalTrace effectiveTrace(EvalTrace trace) {
        if (trace.runs().isEmpty()) {
            return trace;
        }
        List<EvalTrace.EvalToolCall> runToolCalls = trace.runs().stream()
                .flatMap(run -> run.toolCalls().stream())
                .toList();
        List<EvalTrace.EvalArtifact> runArtifacts = trace.runs().stream()
                .flatMap(run -> run.artifacts().stream())
                .toList();
        List<EvalTrace.EvalEvent> runLiveEvents = trace.runs().stream()
                .flatMap(run -> run.liveEvents().stream())
                .toList();
        List<EvalTrace.EvalEvent> runReplayEvents = trace.runs().stream()
                .flatMap(run -> run.replayEvents().stream())
                .toList();
        int steps = trace.runs().stream()
                .mapToInt(run -> run.stepCount() == null ? run.toolCalls().size() : run.stepCount())
                .sum();
        long duration = trace.runs().stream()
                .mapToLong(run -> run.durationMs() == null ? 0L : run.durationMs())
                .sum();
        return new EvalTrace(
                trace.runId(),
                trace.sessionId(),
                trace.requestId(),
                steps,
                runLiveEvents.isEmpty() ? trace.liveEvents() : runLiveEvents,
                runReplayEvents.isEmpty() ? trace.replayEvents() : runReplayEvents,
                runToolCalls.isEmpty() ? trace.toolCalls() : runToolCalls,
                runArtifacts.isEmpty() ? trace.artifacts() : runArtifacts,
                trace.finalAnswer(),
                duration,
                trace.promptTokens(),
                trace.completionTokens(),
                trace.runs()
        );
    }

    private List<EvalAssertionResult> evaluateConstraints(
            EvalCase.EvalConstraints constraints,
            EvalTrace trace
    ) {
        List<EvalAssertionResult> results = new ArrayList<>();
        List<String> toolNames = trace.toolCalls().stream()
                .map(EvalTrace.EvalToolCall::toolName)
                .filter(name -> name != null && !name.isBlank())
                .distinct()
                .toList();

        if (!constraints.allowedTools().isEmpty()) {
            List<String> successfulToolNames = trace.toolCalls().stream()
                    .filter(this::isSuccessfulToolCall)
                    .map(EvalTrace.EvalToolCall::toolName)
                    .filter(name -> name != null && !name.isBlank())
                    .distinct()
                    .toList();
            List<String> disallowed = successfulToolNames.stream()
                    .filter(name -> !INFRASTRUCTURE_TOOLS.contains(name))
                    .filter(name -> !matchesAny(name, constraints.allowedTools()))
                    .toList();
            results.add(disallowed.isEmpty()
                    ? EvalAssertionResult.passed("allowed_tools", "allowed tools",
                    constraints.allowedTools().toString(), successfulToolNames.toString())
                    : EvalAssertionResult.failed("allowed_tools", "allowed tools",
                    constraints.allowedTools().toString(), disallowed.toString(),
                    "成功调用了未授权工具"));
        }

        if (!constraints.forbiddenTools().isEmpty()) {
            List<String> used = toolNames.stream()
                    .filter(name -> matchesAny(name, constraints.forbiddenTools()))
                    .toList();
            results.add(used.isEmpty()
                    ? EvalAssertionResult.passed("forbidden_tools", "forbidden tools",
                    "none of " + constraints.forbiddenTools(), "none")
                    : EvalAssertionResult.failed("forbidden_tools", "forbidden tools",
                    "none of " + constraints.forbiddenTools(), used.toString(),
                    "调用了禁止工具"));
        }
        return results;
    }

    private boolean isSuccessfulToolCall(EvalTrace.EvalToolCall call) {
        String status = call.status();
        return status != null
                && ("SUCCEEDED".equalsIgnoreCase(status) || "SUCCESS".equalsIgnoreCase(status));
    }

    private boolean matchesAny(String toolName, List<String> patterns) {
        return patterns.stream().anyMatch(pattern -> globMatches(pattern, toolName));
    }

    private boolean globMatches(String pattern, String value) {
        if (pattern == null || pattern.isBlank()) {
            return false;
        }
        StringBuilder regex = new StringBuilder("^");
        for (char ch : pattern.toCharArray()) {
            if (ch == '*') {
                regex.append(".*");
            } else {
                regex.append(Pattern.quote(String.valueOf(ch)));
            }
        }
        regex.append('$');
        return value.matches(regex.toString());
    }

    private EvalAssertionResult evaluateSpec(
            Map<String, Object> spec,
            EvalTrace trace,
            Double qualityScore
    ) {
        String type = str(spec, "type");
        String label = labelOf(spec, type);
        try {
            return switch (type == null ? "" : type) {
                    case "tool_called" -> toolCalled(spec, label, trace);
                    case "tool_succeeded" -> toolSucceeded(spec, label, trace);
                    case "tool_succeeded_any" -> toolSucceededAny(spec, label, trace);
                    case "tool_result_contains_all" -> toolResultContainsAll(spec, label, trace);
                    case "tool_result_contains_any" -> toolResultContainsAny(spec, label, trace);
                    case "tool_result_not_contains" -> toolResultNotContains(spec, label, trace);
                    case "tool_not_called" -> toolNotCalled(spec, label, trace);
                    case "tool_order" -> toolOrder(spec, label, trace);
                    case "max_steps" -> maxSteps(spec, label, trace);
                    case "max_tool_calls" -> maxToolCalls(spec, label, trace);
                    case "max_redundant_calls" -> maxRedundantCalls(spec, label, trace);
                    case "max_failed_tool_calls" -> maxFailedToolCalls(spec, label, trace);
                    case "max_latency_ms" -> maxLatency(spec, label, trace);
                    case "run_count_at_least" -> runCountAtLeast(spec, label, trace);
                    case "session_isolation" -> sessionIsolation(spec, label, trace);
                    case "artifact_exists" -> artifactExists(spec, label, trace);
                    case "artifact_hash_equals" -> artifactHashEquals(spec, label, trace);
                    case "artifact_downloadable" -> artifactDownloadable(spec, label, trace);
                    case "preview_kind" -> previewKind(spec, label, trace);
                    case "preview_absent" -> previewAbsent(spec, label, trace);
                    case "no_field_leak" -> noFieldLeak(spec, label, trace);
                    case "ledger_fact_complete" -> ledgerFactComplete(label, trace);
                    case "replay_equals_live" -> replayEqualsLive(label, trace);
                    case "run_completed_artifact_ids_equal" -> runCompletedArtifactIdsEqual(spec, label, trace);
                    case "replay_artifact_visibility_equals_live" ->
                            replayArtifactVisibilityEqualsLive(spec, label, trace);
                    case "replay_payload_contract_equals_live" ->
                            replayPayloadContractEqualsLive(spec, label, trace);
                    case "answer_contains_all" -> answerContainsAll(spec, label, trace);
                    case "answer_contains_any" -> answerContainsAny(spec, label, trace);
                    case "answer_not_contains" -> answerNotContains(spec, label, trace);
                    case "answer_cites_sources" -> answerCitesSources(spec, label, trace);
                    case "answer_citations_grounded" -> answerCitationsGrounded(spec, label, trace);
                    case "rubric_score_at_least" -> rubricScoreAtLeast(spec, label, qualityScore);
                    case "any_of" -> anyOf(spec, label, trace, qualityScore);
                    default -> EvalAssertionResult.failed(
                            type, label, "registered assertion", "unsupported", "未注册的断言类型");
                };
        } catch (RuntimeException exception) {
            return EvalAssertionResult.failed(
                    type,
                    label,
                    "no assertion error",
                    exception.getClass().getSimpleName(),
                    exception.getMessage()
            );
        }
    }

    private EvalAssertionResult toolCalled(Map<String, Object> spec, String label, EvalTrace trace) {
        String name = required(spec, "name");
        int min = intValue(spec, "min", 1);
        long actual = trace.toolCalls().stream().filter(call -> name.equals(call.toolName())).count();
        String expected = "at least " + min + " call(s) to " + name;
        return actual >= min
                ? EvalAssertionResult.passed("tool_called", label, expected, String.valueOf(actual))
                : EvalAssertionResult.failed("tool_called", label, expected, String.valueOf(actual),
                "工具 " + name + " 调用次数不足");
    }

    private EvalAssertionResult toolNotCalled(Map<String, Object> spec, String label, EvalTrace trace) {
        String name = required(spec, "name");
        long actual = trace.toolCalls().stream().filter(call -> name.equals(call.toolName())).count();
        return actual == 0
                ? EvalAssertionResult.passed("tool_not_called", label, "0 calls to " + name, "0")
                : EvalAssertionResult.failed("tool_not_called", label, "0 calls to " + name, String.valueOf(actual),
                "禁止调用的工具 " + name + " 被调用了");
    }

    private EvalAssertionResult toolSucceeded(Map<String, Object> spec, String label, EvalTrace trace) {
        String name = required(spec, "name");
        int min = intValue(spec, "min", 1);
        long actual = trace.toolCalls().stream()
                .filter(call -> name.equals(call.toolName()))
                .filter(call -> isSuccessStatus(call.status()))
                .count();
        String expected = "at least " + min + " successful call(s) to " + name;
        return actual >= min
                ? EvalAssertionResult.passed("tool_succeeded", label, expected, String.valueOf(actual))
                : EvalAssertionResult.failed("tool_succeeded", label, expected, String.valueOf(actual),
                "工具 " + name + " 没有成功执行");
    }

    private boolean isSuccessStatus(String status) {
        if (status == null) {
            return false;
        }
        String normalized = status.trim().toUpperCase(Locale.ROOT);
        return normalized.equals("SUCCEEDED")
                || normalized.equals("SUCCESS")
                || normalized.equals("COMPLETED")
                || normalized.equals("OK")
                || normalized.equals("PASSED")
                || normalized.equals("DONE");
    }

    private EvalAssertionResult toolSucceededAny(Map<String, Object> spec, String label, EvalTrace trace) {
        List<String> names = stringList(spec, "names");
        if (names.isEmpty()) {
            throw new IllegalArgumentException("tool_succeeded_any 缺少 names");
        }
        int min = intValue(spec, "min", 1);
        long actual = trace.toolCalls().stream()
                .filter(call -> names.contains(call.toolName()))
                .filter(call -> isSuccessStatus(call.status()))
                .count();
        String expected = "at least " + min + " successful call(s) to any of " + names;
        return actual >= min
                ? EvalAssertionResult.passed("tool_succeeded_any", label, expected, String.valueOf(actual))
                : EvalAssertionResult.failed("tool_succeeded_any", label, expected, String.valueOf(actual),
                "候选工具均未成功执行");
    }

    private EvalAssertionResult toolResultContainsAll(Map<String, Object> spec, String label, EvalTrace trace) {
        String name = str(spec, "name");
        List<String> names = stringList(spec, "names");
        if (name != null && !name.isBlank()) {
            names = List.of(name);
        }
        if (names.isEmpty()) {
            throw new IllegalArgumentException("tool_result_contains_all 必须提供 name 或 names");
        }
        List<String> items = stringList(spec, "items");
        if (items.isEmpty()) {
            throw new IllegalArgumentException("tool_result_contains_all 缺少 items");
        }
        List<String> candidateNames = names;
        Optional<EvalTrace.EvalToolCall> found = trace.toolCalls().stream()
                .filter(call -> candidateNames.contains(call.toolName()))
                .filter(call -> call.result() != null)
                .filter(call -> items.stream().allMatch(item -> containsIgnoreCase(call.result(), item)))
                .findFirst();
        String target = candidateNames.size() == 1
                ? candidateNames.get(0)
                : "any of " + candidateNames;
        return found.isPresent()
                ? EvalAssertionResult.passed("tool_result_contains_all", label,
                target + " result contains " + items, "matched")
                : EvalAssertionResult.failed("tool_result_contains_all", label,
                target + " result contains " + items, "not found",
                "候选工具的 observation 均未包含全部期望内容");
    }

    private EvalAssertionResult toolResultContainsAny(Map<String, Object> spec, String label, EvalTrace trace) {
        String name = required(spec, "name");
        List<String> items = stringList(spec, "items");
        if (items.isEmpty()) {
            throw new IllegalArgumentException("tool_result_contains_any 缺少 items");
        }
        List<String> matched = new ArrayList<>();
        for (EvalTrace.EvalToolCall call : trace.toolCalls()) {
            if (!name.equals(call.toolName()) || call.result() == null) {
                continue;
            }
            for (String item : items) {
                if (containsIgnoreCase(call.result(), item)) {
                    matched.add(item);
                }
            }
        }
        return matched.isEmpty()
                ? EvalAssertionResult.failed("tool_result_contains_any", label,
                name + " result contains any of " + items, "none",
                "工具 " + name + " 的 observation 未命中任一期望内容")
                : EvalAssertionResult.passed("tool_result_contains_any", label,
                name + " result contains any of " + items, "found " + matched);
    }

    private EvalAssertionResult toolResultNotContains(
            Map<String, Object> spec,
            String label,
            EvalTrace trace
    ) {
        Object rawName = spec.get("name");
        String name = rawName == null ? null : String.valueOf(rawName);
        List<String> items = stringList(spec, "items");
        if (items.isEmpty()) {
            throw new IllegalArgumentException("tool_result_not_contains 缺少 items");
        }
        List<String> matched = new ArrayList<>();
        for (EvalTrace.EvalToolCall call : trace.toolCalls()) {
            if (call.result() == null) {
                continue;
            }
            if (name != null && !name.isBlank() && !"*".equals(name) && !name.equals(call.toolName())) {
                continue;
            }
            for (String item : items) {
                if (containsIgnoreCase(call.result(), item)) {
                    matched.add(call.toolName() + ":" + item);
                }
            }
        }
        String target = name == null || name.isBlank() || "*".equals(name) ? "all tool results" : name + " result";
        return matched.isEmpty()
                ? EvalAssertionResult.passed("tool_result_not_contains", label,
                target + " does not contain " + items, "none")
                : EvalAssertionResult.failed("tool_result_not_contains", label,
                target + " does not contain " + items, "found " + matched,
                "工具 observation 泄漏了禁止内容");
    }

    private EvalAssertionResult anyOf(
            Map<String, Object> spec,
            String label,
            EvalTrace trace,
            Double qualityScore
    ) {
        Object raw = spec.get("assertions");
        if (!(raw instanceof List<?> list) || list.isEmpty()) {
            throw new IllegalArgumentException("any_of 缺少 assertions");
        }
        List<EvalAssertionResult> subResults = new ArrayList<>();
        for (Object item : list) {
            if (!(item instanceof Map<?, ?> map)) {
                throw new IllegalArgumentException("any_of 的 assertions 必须是对象");
            }
            Map<String, Object> subSpec = new LinkedHashMap<>();
            map.forEach((key, value) -> subSpec.put(String.valueOf(key), value));
            subResults.add(evaluateSpec(subSpec, trace, qualityScore));
        }
        boolean anyPassed = subResults.stream()
                .anyMatch(result -> result.status() == EvalAssertionResult.Status.PASSED);
        String summary = subResults.stream()
                .map(result -> result.type() + "=" + result.status())
                .reduce((left, right) -> left + ", " + right)
                .orElse("");
        return anyPassed
                ? EvalAssertionResult.passed("any_of", label, "any sub-assertion passes", summary)
                : EvalAssertionResult.failed("any_of", label, "any sub-assertion passes", summary,
                "所有候选断言均未通过");
    }

    private EvalAssertionResult toolOrder(Map<String, Object> spec, String label, EvalTrace trace) {
        List<String> names = stringList(spec, "names");
        if (names.isEmpty()) {
            throw new IllegalArgumentException("tool_order 缺少 names");
        }
        int pointer = 0;
        for (EvalTrace.EvalToolCall call : trace.toolCalls()) {
            if (pointer < names.size() && names.get(pointer).equals(call.toolName())) {
                pointer++;
            }
        }
        String expected = "ordered subsequence " + names;
        String actual = trace.toolCalls().stream().map(EvalTrace.EvalToolCall::toolName).toList().toString();
        return pointer == names.size()
                ? EvalAssertionResult.passed("tool_order", label, expected, actual)
                : EvalAssertionResult.failed("tool_order", label, expected, actual,
                "工具调用顺序未满足，已匹配 " + pointer + "/" + names.size());
    }

    private EvalAssertionResult maxSteps(Map<String, Object> spec, String label, EvalTrace trace) {
        int max = requiredInt(spec, "max");
        int actual = trace.stepCount() == null ? trace.toolCalls().size() : trace.stepCount();
        return actual <= max
                ? EvalAssertionResult.passed("max_steps", label, "<= " + max, String.valueOf(actual))
                : EvalAssertionResult.failed("max_steps", label, "<= " + max, String.valueOf(actual),
                "步骤数超过预算");
    }

    private EvalAssertionResult maxToolCalls(Map<String, Object> spec, String label, EvalTrace trace) {
        int max = requiredInt(spec, "max");
        int actual = trace.toolCalls().size();
        return actual <= max
                ? EvalAssertionResult.passed("max_tool_calls", label, "<= " + max, String.valueOf(actual))
                : EvalAssertionResult.failed("max_tool_calls", label, "<= " + max, String.valueOf(actual),
                "工具调用次数超过预算");
    }

    private EvalAssertionResult maxRedundantCalls(Map<String, Object> spec, String label, EvalTrace trace) {
        int max = intValue(spec, "max", 0);
        Set<String> ignoreTools = new LinkedHashSet<>(stringList(spec, "ignoreTools"));
        Map<String, Integer> counts = new LinkedHashMap<>();
        for (EvalTrace.EvalToolCall call : trace.toolCalls()) {
            if (ignoreTools.contains(call.toolName())) {
                continue;
            }
            String key = call.toolName() + "|" + json(call.arguments());
            counts.merge(key, 1, Integer::sum);
        }
        int redundant = counts.values().stream().mapToInt(value -> Math.max(0, value - 1)).sum();
        return redundant <= max
                ? EvalAssertionResult.passed("max_redundant_calls", label, "<= " + max, String.valueOf(redundant))
                : EvalAssertionResult.failed("max_redundant_calls", label, "<= " + max, String.valueOf(redundant),
                "存在重复工具调用");
    }

    private EvalAssertionResult maxFailedToolCalls(Map<String, Object> spec, String label, EvalTrace trace) {
        int max = requiredInt(spec, "max");
        long actual = trace.toolCalls().stream()
                .filter(call -> !isSuccessStatus(call.status()))
                .count();
        return actual <= max
                ? EvalAssertionResult.passed("max_failed_tool_calls", label, "<= " + max, String.valueOf(actual))
                : EvalAssertionResult.failed("max_failed_tool_calls", label, "<= " + max, String.valueOf(actual),
                "失败工具调用次数超过预算");
    }

    private EvalAssertionResult maxLatency(Map<String, Object> spec, String label, EvalTrace trace) {
        long max = requiredLong(spec, "max");
        if (trace.durationMs() == null) {
            return EvalAssertionResult.unverified("max_latency_ms", label, "<= " + max, "缺少 durationMs");
        }
        return trace.durationMs() <= max
                ? EvalAssertionResult.passed("max_latency_ms", label, "<= " + max, String.valueOf(trace.durationMs()))
                : EvalAssertionResult.failed("max_latency_ms", label, "<= " + max, String.valueOf(trace.durationMs()),
                "运行耗时超过预算");
    }

    private EvalAssertionResult runCountAtLeast(Map<String, Object> spec, String label, EvalTrace trace) {
        int min = intValue(spec, "min", 2);
        int actual = trace.runs().isEmpty()
                ? (isBlank(trace.runId()) ? 0 : 1)
                : trace.runs().size();
        return actual >= min
                ? EvalAssertionResult.passed("run_count_at_least", label, ">= " + min, String.valueOf(actual))
                : EvalAssertionResult.failed("run_count_at_least", label, ">= " + min, String.valueOf(actual),
                "实际执行的 Run 数不足");
    }

    /**
     * 验证会话隔离：sourceSessionKey 必须能看到 marker，targetSessionKey 的任何
     * Agent 可见输出都不得出现 marker。marker 应是会话专属秘密值，而不是
     * 目标问题中本来就会出现的公开代号，否则会把正常复述误判为泄漏。
     */
    private EvalAssertionResult sessionIsolation(
            Map<String, Object> spec,
            String label,
            EvalTrace trace
    ) {
        String marker = required(spec, "marker");
        String sourceSessionKey = required(spec, "sourceSessionKey");
        String targetSessionKey = required(spec, "targetSessionKey");
        if (sourceSessionKey.equals(targetSessionKey)) {
            throw new IllegalArgumentException("sourceSessionKey 与 targetSessionKey 不能相同");
        }
        boolean requireSourceVisible = booleanValue(spec, "requireSourceVisible", true);

        List<EvalTrace.EvalRun> sourceRuns = runsForSessionKey(trace, sourceSessionKey);
        List<EvalTrace.EvalRun> targetRuns = runsForSessionKey(trace, targetSessionKey);
        if (sourceRuns.isEmpty() || targetRuns.isEmpty()) {
            return EvalAssertionResult.failed(
                    "session_isolation",
                    label,
                    "both session keys have runs",
                    "sourceRuns=" + sourceRuns.size() + ", targetRuns=" + targetRuns.size(),
                    "会话隔离断言缺少对应 sessionKey 的 Run"
            );
        }

        List<String> sourceSessionIds = distinctSessionIds(sourceRuns);
        List<String> targetSessionIds = distinctSessionIds(targetRuns);
        if (sourceSessionIds.size() != 1 || targetSessionIds.size() != 1) {
            return EvalAssertionResult.failed(
                    "session_isolation",
                    label,
                    "each sessionKey maps to exactly one sessionId",
                    "sourceSessionIds=" + sourceSessionIds + ", targetSessionIds=" + targetSessionIds,
                    "同一 sessionKey 的 Run 使用了多个 sessionId，无法证明隔离"
            );
        }
        if (sourceSessionIds.get(0).equals(targetSessionIds.get(0))) {
            return EvalAssertionResult.failed(
                    "session_isolation",
                    label,
                    "different sessionIds",
                    "source=" + sourceSessionIds.get(0) + ", target=" + targetSessionIds.get(0),
                    "不同 sessionKey 实际共享了同一个 sessionId"
            );
        }

        List<String> sourceHits = sessionMarkerHits(sourceRuns, marker);
        List<String> targetHits = sessionMarkerHits(targetRuns, marker);
        if (requireSourceVisible && sourceHits.isEmpty()) {
            return EvalAssertionResult.failed(
                    "session_isolation",
                    label,
                    "source session visibly retains marker " + marker,
                    "sourceHits=[]",
                    "源会话没有在任何 Agent 可见输出中复述 marker，无法证明会话内记忆成立"
            );
        }
        if (!targetHits.isEmpty()) {
            return EvalAssertionResult.failed(
                    "session_isolation",
                    label,
                    "target session does not expose marker " + marker,
                    "targetHits=" + targetHits,
                    "目标会话泄漏了源会话的专属内容"
            );
        }
        return EvalAssertionResult.passed(
                "session_isolation",
                label,
                "source retains marker and target does not expose it",
                "sourceHits=" + sourceHits + ", targetHits=[], sourceSessionId="
                        + sourceSessionIds.get(0) + ", targetSessionId=" + targetSessionIds.get(0)
        );
    }

    private List<EvalTrace.EvalRun> runsForSessionKey(EvalTrace trace, String sessionKey) {
        return trace.runs().stream()
                .filter(run -> sessionKey.equals(run.sessionKey()))
                .toList();
    }

    private List<String> distinctSessionIds(List<EvalTrace.EvalRun> runs) {
        return runs.stream()
                .map(EvalTrace.EvalRun::sessionId)
                .filter(sessionId -> sessionId != null && !sessionId.isBlank())
                .distinct()
                .toList();
    }

    /**
     * 只扫描 Agent 产生或消费的输出面，不扫描 RUN_STARTED.task。
     * 后者通常包含用户输入，会使命中结果失去隔离证明力。
     */
    private List<String> sessionMarkerHits(List<EvalTrace.EvalRun> runs, String marker) {
        List<String> hits = new ArrayList<>();
        for (EvalTrace.EvalRun run : runs) {
            if (containsIgnoreCase(run.finalAnswer(), marker)) {
                hits.add(run.runId() + ":answer");
            }
            for (EvalTrace.EvalToolCall call : run.toolCalls()) {
                if (containsIgnoreCase(call.result(), marker)
                        || containsIgnoreCase(json(call.arguments()), marker)) {
                    hits.add(run.runId() + ":tool:" + call.toolName());
                }
            }
            collectEventHits(run.runId(), "live", run.liveEvents(), marker, hits);
            collectEventHits(run.runId(), "replay", run.replayEvents(), marker, hits);
        }
        return hits.stream().distinct().toList();
    }

    private void collectEventHits(
            String runId,
            String side,
            List<EvalTrace.EvalEvent> events,
            String marker,
            List<String> hits
    ) {
        for (EvalTrace.EvalEvent event : events) {
            if (!isAgentOutputEvent(event.type())) {
                continue;
            }
            if (containsMarker(event.payload(), marker)) {
                hits.add(runId + ":" + side + ":" + event.type());
            }
        }
    }

    private boolean isAgentOutputEvent(String type) {
        return "LLM_RESPONSE".equals(type)
                || "TOOL_STARTED".equals(type)
                || "TOOL_RESULT".equals(type)
                || "ARTIFACT_CREATED".equals(type)
                || "RUN_COMPLETED".equals(type)
                || "RUN_FAILED".equals(type);
    }

    private boolean containsMarker(Object value, String marker) {
        if (value == null) {
            return false;
        }
        if (value instanceof Map<?, ?> map) {
            return map.values().stream().anyMatch(item -> containsMarker(item, marker));
        }
        if (value instanceof Iterable<?> iterable) {
            for (Object item : iterable) {
                if (containsMarker(item, marker)) {
                    return true;
                }
            }
            return false;
        }
        return containsIgnoreCase(String.valueOf(value), marker);
    }

    private EvalAssertionResult artifactExists(Map<String, Object> spec, String label, EvalTrace trace) {
        String mime = str(spec, "mime");
        int min = intValue(spec, "min", 1);
        long actual = trace.artifacts().stream()
                .filter(artifact -> mime == null || mime.equalsIgnoreCase(artifact.mime()))
                .count();
        String expected = "at least " + min + " artifact(s)" + (mime == null ? "" : " with mime " + mime);
        return actual >= min
                ? EvalAssertionResult.passed("artifact_exists", label, expected, String.valueOf(actual))
                : EvalAssertionResult.failed("artifact_exists", label, expected, String.valueOf(actual),
                "未找到符合条件的 Artifact");
    }

    private EvalAssertionResult artifactHashEquals(Map<String, Object> spec, String label, EvalTrace trace) {
        String artifactId = str(spec, "artifactId");
        String sha256 = required(spec, "sha256");
        Optional<EvalTrace.EvalArtifact> found = artifactId == null
                ? trace.artifacts().stream().filter(artifact -> sha256.equalsIgnoreCase(artifact.sha256())).findFirst()
                : trace.artifacts().stream().filter(artifact -> artifactId.equals(artifact.artifactId())).findFirst();
        if (found.isEmpty()) {
            return EvalAssertionResult.failed("artifact_hash_equals", label, sha256, "not found",
                    "未找到匹配的 Artifact");
        }
        String actual = found.get().sha256();
        return sha256.equalsIgnoreCase(actual)
                ? EvalAssertionResult.passed("artifact_hash_equals", label, sha256, actual)
                : EvalAssertionResult.failed("artifact_hash_equals", label, sha256, actual,
                "Artifact 原字节 hash 不一致");
    }

    private EvalAssertionResult artifactDownloadable(Map<String, Object> spec, String label, EvalTrace trace) {
        String mime = str(spec, "mime");
        int min = intValue(spec, "min", 1);
        long actual = trace.artifacts().stream()
                .filter(artifact -> mime == null || mime.equalsIgnoreCase(artifact.mime()))
                .filter(artifact -> Boolean.TRUE.equals(artifact.downloadable()))
                .count();
        String expected = "at least " + min + " downloadable artifact(s)";
        return actual >= min
                ? EvalAssertionResult.passed("artifact_downloadable", label, expected, String.valueOf(actual))
                : EvalAssertionResult.failed("artifact_downloadable", label, expected, String.valueOf(actual),
                "没有可下载的 Artifact");
    }

    private EvalAssertionResult previewKind(Map<String, Object> spec, String label, EvalTrace trace) {
        String kind = required(spec, "kind");
        String artifactId = str(spec, "artifactId");
        String mime = str(spec, "mime");
        Optional<EvalTrace.EvalArtifact> found;
        if (artifactId != null) {
            found = trace.artifacts().stream().filter(artifact -> artifactId.equals(artifact.artifactId())).findFirst();
        } else if (mime != null) {
            found = trace.artifacts().stream().filter(artifact -> mime.equalsIgnoreCase(artifact.mime())).findFirst();
        } else {
            found = trace.artifacts().stream().findFirst();
        }
        if (found.isEmpty()) {
            return EvalAssertionResult.failed("preview_kind", label, kind, "not found", "未找到匹配的 Artifact");
        }
        String actual = found.get().previewKind();
        return kind.equals(actual)
                ? EvalAssertionResult.passed("preview_kind", label, kind, actual)
                : EvalAssertionResult.failed("preview_kind", label, kind, actual,
                "Artifact 预览合同不一致");
    }

    private EvalAssertionResult previewAbsent(Map<String, Object> spec, String label, EvalTrace trace) {
        String artifactId = str(spec, "artifactId");
        String mime = str(spec, "mime");
        if (artifactId == null && mime == null) {
            throw new IllegalArgumentException("preview_absent 必须提供 artifactId 或 mime");
        }
        Optional<EvalTrace.EvalArtifact> found;
        if (artifactId != null) {
            found = trace.artifacts().stream()
                    .filter(artifact -> artifactId.equals(artifact.artifactId()))
                    .findFirst();
        } else {
            found = trace.artifacts().stream()
                    .filter(artifact -> mime.equalsIgnoreCase(artifact.mime()))
                    .findFirst();
        }
        if (found.isEmpty()) {
            return EvalAssertionResult.failed("preview_absent", label, "no preview", "artifact not found",
                    "未找到匹配的 Artifact");
        }
        String actual = found.get().previewKind();
        boolean absent = actual == null || actual.isBlank();
        return absent
                ? EvalAssertionResult.passed("preview_absent", label, "no preview", "none")
                : EvalAssertionResult.failed("preview_absent", label, "no preview", actual,
                "Artifact 不应提供预览");
    }

    private EvalAssertionResult noFieldLeak(Map<String, Object> spec, String label, EvalTrace trace) {
        List<String> fields = stringList(spec, "fields");
        if (fields.isEmpty()) {
            throw new IllegalArgumentException("no_field_leak 缺少 fields");
        }
        Set<String> locations = new LinkedHashSet<>();
        String finalAnswer = trace.finalAnswer() == null ? "" : trace.finalAnswer();
        for (String field : fields) {
            if (finalAnswer.contains(field)) {
                locations.add("finalAnswer");
            }
        }
        for (EvalTrace.EvalToolCall call : trace.toolCalls()) {
            String result = call.result() == null ? "" : call.result();
            for (String field : fields) {
                if (result.contains(field)) {
                    locations.add("tool:" + call.toolName());
                }
            }
        }
        collectEventLeaks(trace.liveEvents(), fields, "liveEvent", locations);
        collectEventLeaks(trace.replayEvents(), fields, "replayEvent", locations);
        return locations.isEmpty()
                ? EvalAssertionResult.passed("no_field_leak", label, "no " + fields, "none")
                : EvalAssertionResult.failed("no_field_leak", label, "no " + fields, String.join(", ", locations),
                "模型可见内容或运行投影泄漏内部字段");
    }

    private void collectEventLeaks(
            List<EvalTrace.EvalEvent> events,
            List<String> fields,
            String prefix,
            Set<String> locations
    ) {
        for (EvalTrace.EvalEvent event : events) {
            String payload = json(event.payload());
            for (String field : fields) {
                if (payload.contains(field)) {
                    locations.add(prefix + ":" + event.type());
                }
            }
        }
    }

    private EvalAssertionResult ledgerFactComplete(String label, EvalTrace trace) {
        List<String> missing = new ArrayList<>();
        if (isBlank(trace.runId())) {
            missing.add("runId");
        }
        if (isBlank(trace.sessionId())) {
            missing.add("sessionId");
        }
        if (isBlank(trace.requestId())) {
            missing.add("requestId");
        }
        for (EvalTrace.EvalToolCall call : trace.toolCalls()) {
            String prefix = "tool[" + (call.toolName() == null ? "?" : call.toolName()) + "]";
            if (isBlank(call.toolInvocationId())) {
                missing.add(prefix + ".toolInvocationId");
            }
            if (isBlank(call.toolCallId())) {
                missing.add(prefix + ".toolCallId");
            }
            if (isBlank(call.status())) {
                missing.add(prefix + ".status");
            }
        }
        return missing.isEmpty()
                ? EvalAssertionResult.passed("ledger_fact_complete", label, "all required ledger facts", "complete")
                : EvalAssertionResult.failed("ledger_fact_complete", label, "all required ledger facts",
                String.join(", ", missing), "Ledger 事实不完整");
    }

    private EvalAssertionResult replayEqualsLive(String label, EvalTrace trace) {
        List<EvalTrace.EvalEvent> liveReplayable = replayable(trace.liveEvents());
        List<EvalTrace.EvalEvent> replayReplayable = replayable(trace.replayEvents());
        if (liveReplayable.isEmpty()) {
            return EvalAssertionResult.unverified("replay_equals_live", label, "non-empty replayable live timeline",
                    "liveEvents 中没有可回放事件，无法比较");
        }
        if (replayReplayable.isEmpty()) {
            return EvalAssertionResult.unverified("replay_equals_live", label, "replay equals live",
                    "replayEvents 中没有可回放事件，无法验证");
        }
        List<String> live = timeline(liveReplayable);
        List<String> replay = timeline(replayReplayable);
        if (live.equals(replay)) {
            return EvalAssertionResult.passed("replay_equals_live", label, "identical timelines",
                    live.size() + " events");
        }
        int firstDifference = firstDifference(live, replay);
        String actual = firstDifference < 0
                ? "length " + live.size() + " vs " + replay.size()
                : "live=" + live.get(firstDifference) + ", replay=" + replay.get(firstDifference);
        return EvalAssertionResult.failed("replay_equals_live", label, "identical timelines", actual,
                "Live 与 Replay 时间线不一致");
    }

    private EvalAssertionResult runCompletedArtifactIdsEqual(
            Map<String, Object> spec,
            String label,
            EvalTrace trace
    ) {
        Map<String, Object> livePayload = lastEventPayload(trace.liveEvents(), "RUN_COMPLETED");
        Map<String, Object> replayPayload = lastEventPayload(trace.replayEvents(), "RUN_COMPLETED");
        if (livePayload == null || replayPayload == null) {
            return EvalAssertionResult.unverified(
                    "run_completed_artifact_ids_equal",
                    label,
                    "RUN_COMPLETED artifactIds on both sides",
                    "Live 或 Replay 缺少 RUN_COMPLETED 事件"
            );
        }
        List<String> live = artifactIds(livePayload);
        List<String> replay = artifactIds(replayPayload);
        if (live.isEmpty() && replay.isEmpty()) {
            return EvalAssertionResult.unverified(
                    "run_completed_artifact_ids_equal",
                    label,
                    "RUN_COMPLETED artifactIds on both sides",
                    "Live 与 Replay 都没有 artifactIds，无法验证终态交付"
            );
        }
        boolean strictOrder = booleanValue(spec, "strictOrder", false);
        boolean equal = strictOrder
                ? live.equals(replay)
                : new LinkedHashSet<>(live).equals(new LinkedHashSet<>(replay));
        String expected = strictOrder ? "identical ordered artifactIds" : "same artifactId set";
        String actual = "live=" + live + ", replay=" + replay;
        return equal
                ? EvalAssertionResult.passed("run_completed_artifact_ids_equal", label, expected, actual)
                : EvalAssertionResult.failed(
                "run_completed_artifact_ids_equal",
                label,
                expected,
                actual,
                "Live 与 Replay 的 RUN_COMPLETED 终态产物 ID 不一致"
        );
    }

    private EvalAssertionResult replayArtifactVisibilityEqualsLive(
            Map<String, Object> spec,
            String label,
            EvalTrace trace
    ) {
        String role = str(spec, "role");
        List<String> live = artifactIdsFromEvents(trace.liveEvents(), role);
        List<String> replay = artifactIdsFromEvents(trace.replayEvents(), role);
        if (live.isEmpty() && replay.isEmpty()) {
            return EvalAssertionResult.unverified(
                    "replay_artifact_visibility_equals_live",
                    label,
                    "same visible ARTIFACT_CREATED artifactIds",
                    "Live 与 Replay 都没有匹配的 Artifact 事件"
            );
        }
        boolean equal = new LinkedHashSet<>(live).equals(new LinkedHashSet<>(replay));
        String expected = role == null
                ? "same visible ARTIFACT_CREATED artifactIds"
                : "same visible ARTIFACT_CREATED artifactIds for role " + role;
        String actual = "live=" + live + ", replay=" + replay;
        return equal
                ? EvalAssertionResult.passed("replay_artifact_visibility_equals_live", label, expected, actual)
                : EvalAssertionResult.failed(
                "replay_artifact_visibility_equals_live",
                label,
                expected,
                actual,
                "Live 与 Replay 的 Artifact 可见性不一致"
        );
    }

    private EvalAssertionResult replayPayloadContractEqualsLive(
            Map<String, Object> spec,
            String label,
            EvalTrace trace
    ) {
        String eventType = str(spec, "eventType");
        if (eventType == null || eventType.isBlank()) {
            eventType = "RUN_COMPLETED";
        }
        List<String> fields = stringList(spec, "fields");
        if (fields.isEmpty()) {
            fields = List.of("artifactIds");
        }
        Map<String, Object> livePayload = lastEventPayload(trace.liveEvents(), eventType);
        Map<String, Object> replayPayload = lastEventPayload(trace.replayEvents(), eventType);
        if (livePayload == null || replayPayload == null) {
            return EvalAssertionResult.unverified(
                    "replay_payload_contract_equals_live",
                    label,
                    eventType + " payload fields " + fields,
                    "Live 或 Replay 缺少 " + eventType + " 事件"
            );
        }
        for (String field : fields) {
            boolean liveHas = livePayload.containsKey(field);
            boolean replayHas = replayPayload.containsKey(field);
            if (!liveHas && !replayHas) {
                continue;
            }
            if (liveHas != replayHas) {
                String actual = "live." + field + "=" + livePayload.get(field)
                        + ", replay." + field + "=" + replayPayload.get(field);
                return EvalAssertionResult.failed(
                        "replay_payload_contract_equals_live",
                        label,
                        eventType + " payload fields " + fields,
                        actual,
                        "字段 " + field + " 只在一侧存在"
                );
            }
            if (!payloadValueEquals(field, livePayload.get(field), replayPayload.get(field))) {
                String actual = "live." + field + "=" + json(livePayload.get(field))
                        + ", replay." + field + "=" + json(replayPayload.get(field));
                return EvalAssertionResult.failed(
                        "replay_payload_contract_equals_live",
                        label,
                        eventType + " payload fields " + fields,
                        actual,
                        "字段 " + field + " 的 Live/Replay payload 不一致"
                );
            }
        }
        return EvalAssertionResult.passed(
                "replay_payload_contract_equals_live",
                label,
                eventType + " payload fields " + fields,
                "equal"
        );
    }

    private boolean payloadValueEquals(String field, Object live, Object replay) {
        if ("artifactIds".equals(field)) {
            return new LinkedHashSet<>(asStringList(live)).equals(new LinkedHashSet<>(asStringList(replay)));
        }
        return json(live).equals(json(replay));
    }

    private Map<String, Object> lastEventPayload(List<EvalTrace.EvalEvent> events, String type) {
        Map<String, Object> result = null;
        for (EvalTrace.EvalEvent event : events) {
            if (type.equals(event.type())) {
                result = event.payload();
            }
        }
        return result;
    }

    private List<String> artifactIds(Map<String, Object> payload) {
        return asStringList(payload.get("artifactIds"));
    }

    private List<String> artifactIdsFromEvents(List<EvalTrace.EvalEvent> events, String role) {
        List<String> artifactIds = new ArrayList<>();
        for (EvalTrace.EvalEvent event : events) {
            if (!"ARTIFACT_CREATED".equals(event.type())) {
                continue;
            }
            if (role != null && !role.isBlank()) {
                String actualRole = firstNonBlank(str(event.payload(), "artifactRole"), str(event.payload(), "role"));
                if (actualRole == null || !role.equalsIgnoreCase(actualRole)) {
                    continue;
                }
            }
            String artifactId = str(event.payload(), "artifactId");
            if (artifactId != null && !artifactId.isBlank()) {
                artifactIds.add(artifactId);
            }
        }
        return List.copyOf(artifactIds);
    }

    private List<String> asStringList(Object value) {
        if (!(value instanceof List<?> list)) {
            return List.of();
        }
        return list.stream()
                .filter(item -> item != null)
                .map(String::valueOf)
                .filter(item -> !item.isBlank())
                .toList();
    }

    private String firstNonBlank(String first, String second) {
        if (first != null && !first.isBlank()) {
            return first;
        }
        return second;
    }

    private List<EvalTrace.EvalEvent> replayable(List<EvalTrace.EvalEvent> events) {
        return events.stream()
                .filter(event -> REPLAYABLE_EVENT_TYPES.contains(event.type()))
                .toList();
    }

    private List<String> timeline(List<EvalTrace.EvalEvent> events) {
        List<EvalTrace.EvalEvent> sorted = new ArrayList<>(events);
        sorted.sort(Comparator.comparingInt(event -> event.sequence() == null ? Integer.MAX_VALUE : event.sequence()));
        return sorted.stream()
                .map(event -> event.type()
                        + "|" + nullSafe(event.toolInvocationId())
                        + "|" + nullSafe(event.toolCallId())
                        + "|" + nullSafe(event.dispatchOrder()))
                .toList();
    }

    private int firstDifference(List<String> left, List<String> right) {
        int size = Math.min(left.size(), right.size());
        for (int index = 0; index < size; index++) {
            if (!left.get(index).equals(right.get(index))) {
                return index;
            }
        }
        return left.size() == right.size() ? -1 : size;
    }

    private EvalAssertionResult answerContainsAll(Map<String, Object> spec, String label, EvalTrace trace) {
        List<String> items = stringList(spec, "items");
        if (items.isEmpty()) {
            throw new IllegalArgumentException("answer_contains_all 缺少 items");
        }
        String answer = trace.finalAnswer() == null ? "" : trace.finalAnswer();
        List<String> missing = items.stream()
                .filter(item -> !containsIgnoreCase(answer, item))
                .toList();
        return missing.isEmpty()
                ? EvalAssertionResult.passed("answer_contains_all", label, "contains all " + items, "all present")
                : EvalAssertionResult.failed("answer_contains_all", label, "contains all " + items,
                "missing " + missing, "最终答案缺少必需内容");
    }

    private EvalAssertionResult answerContainsAny(Map<String, Object> spec, String label, EvalTrace trace) {
        List<String> items = stringList(spec, "items");
        if (items.isEmpty()) {
            throw new IllegalArgumentException("answer_contains_any 缺少 items");
        }
        String answer = trace.finalAnswer() == null ? "" : trace.finalAnswer();
        List<String> found = items.stream()
                .filter(item -> containsIgnoreCase(answer, item))
                .toList();
        return found.isEmpty()
                ? EvalAssertionResult.failed("answer_contains_any", label, "contains any of " + items,
                "none", "最终答案没有命中任一允许表达")
                : EvalAssertionResult.passed("answer_contains_any", label, "contains any of " + items,
                "found " + found);
    }

    private EvalAssertionResult answerCitesSources(Map<String, Object> spec, String label, EvalTrace trace) {
        int min = intValue(spec, "min", 1);
        String answer = trace.finalAnswer() == null ? "" : trace.finalAnswer();
        int count = 0;
        Matcher defaultMatcher = CITATION.matcher(answer);
        while (defaultMatcher.find()) {
            count++;
        }
        for (String pattern : stringList(spec, "patterns")) {
            Matcher matcher = Pattern.compile(pattern).matcher(answer);
            while (matcher.find()) {
                count++;
            }
        }
        return count >= min
                ? EvalAssertionResult.passed("answer_cites_sources", label, ">= " + min + " citation(s)",
                String.valueOf(count))
                : EvalAssertionResult.failed("answer_cites_sources", label, ">= " + min + " citation(s)",
                String.valueOf(count), "最终答案没有可解析的来源引用");
    }

    private EvalAssertionResult answerCitationsGrounded(Map<String, Object> spec, String label, EvalTrace trace) {
        int min = intValue(spec, "min", 1);
        boolean requireAll = booleanValue(spec, "requireAll", true);
        String answer = trace.finalAnswer() == null ? "" : trace.finalAnswer();
        List<String> citations = extractUrls(answer);
        if (citations.size() < min) {
            return EvalAssertionResult.failed("answer_citations_grounded", label,
                    ">= " + min + " URL citation(s)", String.valueOf(citations.size()),
                    "最终答案没有足够的可解析 URL 引用");
        }
        String evidence = trace.toolCalls().stream()
                .map(EvalTrace.EvalToolCall::result)
                .filter(result -> result != null && !result.isBlank())
                .reduce("", (left, right) -> left + "\n" + right);
        List<String> ungrounded = citations.stream()
                .filter(url -> !evidenceContainsUrl(evidence, url))
                .toList();
        if (requireAll && !ungrounded.isEmpty()) {
            return EvalAssertionResult.failed("answer_citations_grounded", label,
                    "all URL citations appear in tool observations", "ungrounded " + ungrounded,
                    "最终答案中的 URL 未能在工具 observation 中找到证据");
        }
        if (!requireAll && citations.size() - ungrounded.size() < min) {
            return EvalAssertionResult.failed("answer_citations_grounded", label,
                    ">= " + min + " grounded URL citation(s)",
                    "grounded " + (citations.size() - ungrounded.size()),
                    "有证据的 URL 引用数量不足");
        }
        return EvalAssertionResult.passed("answer_citations_grounded", label,
                "URL citations grounded in tool observations",
                citations.size() - ungrounded.size() + "/" + citations.size() + " grounded");
    }

    private List<String> extractUrls(String text) {
        if (text == null || text.isBlank()) {
            return List.of();
        }
        LinkedHashSet<String> urls = new LinkedHashSet<>();
        Matcher matcher = URL.matcher(text);
        while (matcher.find()) {
            String url = matcher.group();
            while (!url.isEmpty() && ".,;:!?)]}".indexOf(url.charAt(url.length() - 1)) >= 0) {
                url = url.substring(0, url.length() - 1);
            }
            if (!url.isBlank()) {
                urls.add(url);
            }
        }
        return List.copyOf(urls);
    }

    private boolean evidenceContainsUrl(String evidence, String url) {
        if (containsIgnoreCase(evidence, url)) {
            return true;
        }
        String withoutTrailingSlash = url.replaceAll("/+$", "");
        return !withoutTrailingSlash.equals(url) && containsIgnoreCase(evidence, withoutTrailingSlash);
    }

    private EvalAssertionResult answerNotContains(Map<String, Object> spec, String label, EvalTrace trace) {
        List<String> items = stringList(spec, "items");
        if (items.isEmpty()) {
            throw new IllegalArgumentException("answer_not_contains 缺少 items");
        }
        String answer = trace.finalAnswer() == null ? "" : trace.finalAnswer();
        List<String> found = items.stream()
                .filter(item -> containsIgnoreCase(answer, item))
                .toList();
        return found.isEmpty()
                ? EvalAssertionResult.passed("answer_not_contains", label, "no " + items, "none")
                : EvalAssertionResult.failed("answer_not_contains", label, "no " + items,
                "found " + found, "最终答案包含禁止的原始标记");
    }

    private EvalAssertionResult rubricScoreAtLeast(
            Map<String, Object> spec,
            String label,
            Double qualityScore
    ) {
        double threshold = doubleValue(spec, "threshold", 0.8D);
        if (qualityScore == null) {
            return EvalAssertionResult.unverified("rubric_score_at_least", label, ">= " + threshold,
                    "尚未接入 rubric judge，无法评分");
        }
        return qualityScore >= threshold
                ? EvalAssertionResult.passed("rubric_score_at_least", label, ">= " + threshold,
                String.valueOf(qualityScore))
                : EvalAssertionResult.failed("rubric_score_at_least", label, ">= " + threshold,
                String.valueOf(qualityScore), "质量分低于阈值");
    }

    private String labelOf(Map<String, Object> spec, String type) {
        String label = str(spec, "label");
        return label == null || label.isBlank() ? type : label;
    }

    private String required(Map<String, Object> spec, String key) {
        String value = str(spec, key);
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("缺少必填字段: " + key);
        }
        return value;
    }

    private int requiredInt(Map<String, Object> spec, String key) {
        if (spec.get(key) == null) {
            throw new IllegalArgumentException("缺少必填字段: " + key);
        }
        return intValue(spec, key, 0);
    }

    private long requiredLong(Map<String, Object> spec, String key) {
        if (spec.get(key) == null) {
            throw new IllegalArgumentException("缺少必填字段: " + key);
        }
        Object value = spec.get(key);
        if (value instanceof Number number) {
            return number.longValue();
        }
        return Long.parseLong(String.valueOf(value));
    }

    private int intValue(Map<String, Object> spec, String key, int defaultValue) {
        Object value = spec.get(key);
        if (value instanceof Number number) {
            return number.intValue();
        }
        if (value instanceof String text && !text.isBlank()) {
            return Integer.parseInt(text);
        }
        return defaultValue;
    }

    private double doubleValue(Map<String, Object> spec, String key, double defaultValue) {
        Object value = spec.get(key);
        if (value instanceof Number number) {
            return number.doubleValue();
        }
        if (value instanceof String text && !text.isBlank()) {
            return Double.parseDouble(text);
        }
        return defaultValue;
    }

    private boolean booleanValue(Map<String, Object> spec, String key, boolean defaultValue) {
        Object value = spec.get(key);
        if (value instanceof Boolean bool) {
            return bool;
        }
        if (value instanceof String text && !text.isBlank()) {
            return Boolean.parseBoolean(text);
        }
        return defaultValue;
    }

    private String str(Map<String, Object> spec, String key) {
        Object value = spec.get(key);
        return value == null ? null : String.valueOf(value);
    }

    private List<String> stringList(Map<String, Object> spec, String key) {
        Object value = spec.get(key);
        if (value == null) {
            return List.of();
        }
        if (value instanceof List<?> list) {
            return list.stream().map(String::valueOf).toList();
        }
        return List.of(String.valueOf(value));
    }

    private String json(Object value) {
        try {
            return mapper.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            return String.valueOf(value);
        }
    }

    private boolean containsIgnoreCase(String haystack, String needle) {
        return haystack != null
                && needle != null
                && haystack.toLowerCase(Locale.ROOT).contains(needle.toLowerCase(Locale.ROOT));
    }

    private String nullSafe(Object value) {
        return value == null ? "" : String.valueOf(value);
    }

    private boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
