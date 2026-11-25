package com.flocier.test.eval.loader;

import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalLifecycleStatus;

import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 按 suite、capability、priority、status、tags 和 caseId 选择用例。
 * 多值条件使用逗号分隔；tags 采用 AND 语义，只有全部标签都存在时才命中。
 */
public record EvalCaseSelector(
        Set<String> suites,
        Set<String> capabilities,
        Set<String> priorities,
        Set<EvalLifecycleStatus> statuses,
        Set<String> tags,
        Set<String> caseIds
) {
    private static final Set<EvalLifecycleStatus> DEFAULT_STATUSES = Set.of(
            EvalLifecycleStatus.ACTIVE,
            EvalLifecycleStatus.EXPECTED_FAIL,
            EvalLifecycleStatus.BLOCKED
    );

    public EvalCaseSelector {
        suites = normalizeLower(suites);
        capabilities = normalizeLower(capabilities);
        priorities = normalizeUpper(priorities);
        statuses = statuses == null || statuses.isEmpty() ? DEFAULT_STATUSES : Set.copyOf(statuses);
        tags = normalizeLower(tags);
        caseIds = caseIds == null ? Set.of() : Set.copyOf(caseIds);
    }

    public static EvalCaseSelector fromSystemProperties() {
        Set<String> rawStatuses = split(System.getProperty("eval.status"));
        Set<EvalLifecycleStatus> statuses = rawStatuses.stream()
                .map(EvalLifecycleStatus::from)
                .filter(status -> status != null)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        if (rawStatuses.isEmpty()) {
            statuses.addAll(DEFAULT_STATUSES);
        }
        if (Boolean.parseBoolean(System.getProperty("eval.includePlanned", "false"))) {
            statuses.add(EvalLifecycleStatus.PLANNED);
        }
        return new EvalCaseSelector(
                split(System.getProperty("eval.suite")),
                split(System.getProperty("eval.capability")),
                split(System.getProperty("eval.priority")),
                statuses,
                split(System.getProperty("eval.tags")),
                split(System.getProperty("eval.case"))
        );
    }

    public List<EvalCase> select(List<EvalCase> cases) {
        return cases.stream().filter(this::matches).toList();
    }

    public boolean matches(EvalCase evalCase) {
        if (evalCase == null) {
            return false;
        }
        if (!suites.isEmpty() && !suites.contains(lower(evalCase.suite()))) {
            return false;
        }
        if (!capabilities.isEmpty() && !capabilities.contains(lower(evalCase.capability()))) {
            return false;
        }
        if (!priorities.isEmpty() && !priorities.contains(upper(evalCase.priority()))) {
            return false;
        }
        if (!statuses.contains(evalCase.status())) {
            return false;
        }
        if (!caseIds.isEmpty() && !caseIds.contains(evalCase.caseId())) {
            return false;
        }
        if (!tags.isEmpty()) {
            Set<String> caseTags = evalCase.tags().stream()
                    .map(EvalCaseSelector::lower)
                    .collect(Collectors.toSet());
            if (!caseTags.containsAll(tags)) {
                return false;
            }
        }
        return true;
    }

    public String describe() {
        return "suite=" + describeSet(suites)
                + ", capability=" + describeSet(capabilities)
                + ", priority=" + describeSet(priorities)
                + ", status=" + statuses.stream().map(EvalLifecycleStatus::jsonValue).sorted().toList()
                + ", tags=" + describeSet(tags)
                + ", case=" + describeSet(caseIds);
    }

    private static String describeSet(Set<String> values) {
        return values.isEmpty() ? "*" : values.stream().sorted().toList().toString();
    }

    private static Set<String> split(String value) {
        if (value == null || value.isBlank()) {
            return Set.of();
        }
        return Arrays.stream(value.split(","))
                .map(String::trim)
                .filter(item -> !item.isBlank())
                .collect(Collectors.toCollection(LinkedHashSet::new));
    }

    private static Set<String> normalizeLower(Set<String> values) {
        if (values == null || values.isEmpty()) {
            return Set.of();
        }
        return values.stream()
                .filter(value -> value != null && !value.isBlank())
                .map(EvalCaseSelector::lower)
                .collect(Collectors.toCollection(LinkedHashSet::new));
    }

    private static Set<String> normalizeUpper(Set<String> values) {
        if (values == null || values.isEmpty()) {
            return Set.of();
        }
        return values.stream()
                .filter(value -> value != null && !value.isBlank())
                .map(EvalCaseSelector::upper)
                .collect(Collectors.toCollection(LinkedHashSet::new));
    }

    private static String lower(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT);
    }

    private static String upper(String value) {
        return value == null ? "" : value.trim().toUpperCase(Locale.ROOT);
    }
}
