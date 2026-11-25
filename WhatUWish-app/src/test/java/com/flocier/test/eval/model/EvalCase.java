package com.flocier.test.eval.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.util.List;
import java.util.Map;

@JsonIgnoreProperties(ignoreUnknown = true)
public record EvalCase(
        int schemaVersion,
        String caseId,
        String title,
        String suite,
        String capability,
        String priority,
        EvalLifecycleStatus status,
        String owner,
        String issueRef,
        String expiresAt,
        EvalInput input,
        EvalEnvironment environment,
        EvalConstraints constraints,
        List<Map<String, Object>> assertions,
        EvalRubric rubric,
        Integer repeat,
        List<String> tags,
        EvalProvenance provenance
) {
    public EvalCase {
        assertions = assertions == null ? List.of() : List.copyOf(assertions);
        tags = tags == null ? List.of() : List.copyOf(tags);
        repeat = repeat == null ? 1 : repeat;
        input = input == null ? new EvalInput(List.of(), List.of(), List.of()) : input;
        environment = environment == null ? new EvalEnvironment("local", List.of(), "default") : environment;
        constraints = constraints == null
                ? new EvalConstraints(List.of(), List.of(), 20, 30, 300_000L)
                : constraints;
    }

    public EvalCase(
            int schemaVersion,
            String caseId,
            String title,
            String suite,
            String capability,
            String priority,
            EvalLifecycleStatus status,
            String owner,
            String issueRef,
            String expiresAt,
            EvalInput input,
            EvalEnvironment environment,
            EvalConstraints constraints,
            List<Map<String, Object>> assertions,
            EvalRubric rubric,
            Integer repeat,
            List<String> tags
    ) {
        this(schemaVersion, caseId, title, suite, capability, priority, status, owner, issueRef, expiresAt,
                input, environment, constraints, assertions, rubric, repeat, tags, null);
    }

    /**
     * 外部评测资产来源。只有 external suite/tag 的用例必须填写，并能在
     * evaluation/external/manifest.json 中找到同名资产。
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record EvalProvenance(
            String source,
            String license,
            String upstreamId,
            String adaptation,
            String upstreamUrl,
            String upstreamCommit
    ) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record EvalInput(
            List<String> messages,
            List<String> attachments,
            List<String> workspaceSeed,
            List<EvalTurn> turns,
            List<EvalSession> sessions
    ) {
        public EvalInput(List<String> messages, List<String> attachments, List<String> workspaceSeed) {
            this(messages, attachments, workspaceSeed, List.of(), List.of());
        }

        public EvalInput(
                List<String> messages,
                List<String> attachments,
                List<String> workspaceSeed,
                List<EvalTurn> turns
        ) {
            this(messages, attachments, workspaceSeed, turns, List.of());
        }

        public EvalInput {
            messages = messages == null ? List.of() : List.copyOf(messages);
            attachments = attachments == null ? List.of() : List.copyOf(attachments);
            workspaceSeed = workspaceSeed == null ? List.of() : List.copyOf(workspaceSeed);
            turns = turns == null ? List.of() : List.copyOf(turns);
            sessions = sessions == null ? List.of() : List.copyOf(sessions);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record EvalSession(String sessionKey, List<EvalTurn> turns) {
        public EvalSession {
            turns = turns == null ? List.of() : List.copyOf(turns);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record EvalTurn(List<String> messages, List<String> attachments) {
        public EvalTurn {
            messages = messages == null ? List.of() : List.copyOf(messages);
            attachments = attachments == null ? List.of() : List.copyOf(attachments);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record EvalEnvironment(String profile, List<String> requires, String model) {
        public EvalEnvironment {
            profile = profile == null || profile.isBlank() ? "local" : profile;
            requires = requires == null ? List.of() : List.copyOf(requires);
            model = model == null || model.isBlank() ? "default" : model;
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record EvalConstraints(
            List<String> allowedTools,
            List<String> forbiddenTools,
            Integer maxSteps,
            Integer maxToolCalls,
            Long maxLatencyMs
    ) {
        public EvalConstraints {
            allowedTools = allowedTools == null ? List.of() : List.copyOf(allowedTools);
            forbiddenTools = forbiddenTools == null ? List.of() : List.copyOf(forbiddenTools);
            maxSteps = maxSteps == null ? 20 : maxSteps;
            maxToolCalls = maxToolCalls == null ? 30 : maxToolCalls;
            maxLatencyMs = maxLatencyMs == null ? 300_000L : maxLatencyMs;
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record EvalRubric(String id, Double threshold, List<String> criteria) {
        public EvalRubric {
            criteria = criteria == null ? List.of() : List.copyOf(criteria);
        }
    }
}
