package com.flocier.test.eval.loader;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.flocier.test.eval.assertion.EvalAssertionTypes;
import com.flocier.test.eval.model.EvalCase;
import com.flocier.test.eval.model.EvalLifecycleStatus;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Stream;

public final class EvalCaseLoader {
    public static final int SUPPORTED_SCHEMA_VERSION = 1;
    public static final String EXTERNAL_SUITE = "external";
    public static final String EXTERNAL_TAG = "external";

    private static final Pattern CASE_ID = Pattern.compile("[a-z0-9][a-z0-9._-]*");
    private static final Set<String> PRIORITIES = Set.of("P0", "P1", "P2");

    private final Path evaluationRoot;
    private final ObjectMapper mapper;
    private volatile Set<String> externalAssetIds;

    public EvalCaseLoader(Path evaluationRoot) {
        this(evaluationRoot, defaultMapper());
    }

    public EvalCaseLoader(Path evaluationRoot, ObjectMapper mapper) {
        this.evaluationRoot = evaluationRoot.toAbsolutePath().normalize();
        this.mapper = mapper;
    }

    public static ObjectMapper defaultMapper() {
        ObjectMapper mapper = new ObjectMapper();
        mapper.configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false);
        mapper.configure(DeserializationFeature.ACCEPT_SINGLE_VALUE_AS_ARRAY, true);
        return mapper;
    }

    public EvalCase load(Path caseFile) throws IOException {
        EvalCase evalCase = mapper.readValue(caseFile.toFile(), EvalCase.class);
        validate(evalCase, caseFile);
        return evalCase;
    }

    public List<EvalCase> loadSuite(Path suiteDir) throws IOException {
        if (!Files.isDirectory(suiteDir)) {
            return List.of();
        }
        List<EvalCase> cases = new ArrayList<>();
        try (Stream<Path> paths = Files.walk(suiteDir)) {
            List<Path> caseFiles = paths
                    .filter(Files::isRegularFile)
                    .filter(path -> path.getFileName().toString().endsWith(".case.json"))
                    .sorted(Comparator.comparing(Path::toString))
                    .toList();
            for (Path caseFile : caseFiles) {
                cases.add(load(caseFile));
            }
        }
        return List.copyOf(cases);
    }

    public List<EvalCase> loadAll() throws IOException {
        return loadSuite(evaluationRoot.resolve("suites"));
    }

    private void validate(EvalCase evalCase, Path caseFile) {
        String caseId = evalCase.caseId();
        if (evalCase.schemaVersion() != SUPPORTED_SCHEMA_VERSION) {
            throw invalid(caseId, "schemaVersion 必须为 " + SUPPORTED_SCHEMA_VERSION);
        }
        if (caseId == null || !CASE_ID.matcher(caseId).matches()) {
            throw invalid(caseId, "caseId 必须匹配 " + CASE_ID.pattern());
        }
        if (isBlank(evalCase.suite())) {
            throw invalid(caseId, "suite 不能为空");
        }
        if (isBlank(evalCase.capability())) {
            throw invalid(caseId, "capability 不能为空");
        }
        if (evalCase.priority() == null || !PRIORITIES.contains(evalCase.priority().toUpperCase(Locale.ROOT))) {
            throw invalid(caseId, "priority 必须是 P0/P1/P2");
        }
        if (evalCase.status() == null) {
            throw invalid(caseId, "status 不能为空");
        }
        if (evalCase.input().messages().isEmpty()
                && evalCase.input().attachments().isEmpty()
                && evalCase.input().turns().isEmpty()
                && evalCase.input().sessions().isEmpty()) {
            throw invalid(caseId, "input.messages、input.attachments、input.turns 与 input.sessions 不能同时为空");
        }
        if (!evalCase.input().turns().isEmpty() && !evalCase.input().sessions().isEmpty()) {
            throw invalid(caseId, "input.turns 与 input.sessions 不能同时使用");
        }
        if (evalCase.assertions().isEmpty()) {
            throw invalid(caseId, "assertions 不能为空");
        }
        if (evalCase.repeat() < 1) {
            throw invalid(caseId, "repeat 必须大于等于 1");
        }
        if (evalCase.constraints().maxSteps() <= 0
                || evalCase.constraints().maxToolCalls() <= 0
                || evalCase.constraints().maxLatencyMs() <= 0) {
            throw invalid(caseId, "constraints 的步骤、工具调用和延迟预算必须为正数");
        }
        if (evalCase.rubric() != null
                && evalCase.rubric().threshold() != null
                && (evalCase.rubric().threshold() < 0D || evalCase.rubric().threshold() > 1D)) {
            throw invalid(caseId, "rubric.threshold 必须在 0 到 1 之间");
        }
        if (evalCase.status() == EvalLifecycleStatus.EXPECTED_FAIL
                && (isBlank(evalCase.issueRef()) || isBlank(evalCase.expiresAt()))) {
            throw invalid(caseId, "expected-fail 用例必须提供 issueRef 和 expiresAt");
        }
        if (isExternal(evalCase)) {
            validateExternalProvenance(evalCase, caseFile);
        }
        for (Map<String, Object> assertion : evalCase.assertions()) {
            Object type = assertion.get("type");
            if (!(type instanceof String typeValue) || !EvalAssertionTypes.supports(typeValue)) {
                throw invalid(caseId, "未注册的断言类型: " + type);
            }
        }
        for (String attachment : evalCase.input().attachments()) {
            requireFixture(caseId, attachment, caseFile);
        }
        for (EvalCase.EvalTurn turn : evalCase.input().turns()) {
            if (turn.messages().isEmpty() && turn.attachments().isEmpty()) {
                throw invalid(caseId, "每个 turn 的 messages 与 attachments 不能同时为空");
            }
            for (String attachment : turn.attachments()) {
                requireFixture(caseId, attachment, caseFile);
            }
        }
        Set<String> sessionKeys = new java.util.HashSet<>();
        for (EvalCase.EvalSession session : evalCase.input().sessions()) {
            if (isBlank(session.sessionKey())) {
                throw invalid(caseId, "input.sessions[].sessionKey 不能为空");
            }
            if (!sessionKeys.add(session.sessionKey())) {
                throw invalid(caseId, "input.sessions[].sessionKey 不能重复: " + session.sessionKey());
            }
            if (session.turns().isEmpty()) {
                throw invalid(caseId, "input.sessions[].turns 不能为空: " + session.sessionKey());
            }
            for (EvalCase.EvalTurn turn : session.turns()) {
                if (turn.messages().isEmpty() && turn.attachments().isEmpty()) {
                    throw invalid(caseId, "每个 session turn 的 messages 与 attachments 不能同时为空");
                }
                for (String attachment : turn.attachments()) {
                    requireFixture(caseId, attachment, caseFile);
                }
            }
        }
        for (String seed : evalCase.input().workspaceSeed()) {
            requireFixture(caseId, seed, caseFile);
        }
    }

    private boolean isExternal(EvalCase evalCase) {
        if (EXTERNAL_SUITE.equalsIgnoreCase(evalCase.suite())) {
            return true;
        }
        return evalCase.tags().stream().anyMatch(tag -> EXTERNAL_TAG.equalsIgnoreCase(tag));
    }

    private void validateExternalProvenance(EvalCase evalCase, Path caseFile) {
        String caseId = evalCase.caseId();
        EvalCase.EvalProvenance provenance = evalCase.provenance();
        if (provenance == null) {
            throw invalid(caseId, "external 用例必须提供 provenance（source/license/upstreamId/adaptation）");
        }
        if (isBlank(provenance.source())
                || isBlank(provenance.license())
                || isBlank(provenance.upstreamId())
                || isBlank(provenance.adaptation())) {
            throw invalid(caseId, "external 用例的 provenance 必须包含非空的 source/license/upstreamId/adaptation");
        }
        if (isBlank(evalCase.owner())) {
            throw invalid(caseId, "external 用例必须指定 owner");
        }
        Set<String> declaredAssets = externalAssetIds();
        if (!declaredAssets.isEmpty() && !declaredAssets.contains(provenance.source())) {
            throw invalid(caseId, "provenance.source 未在 evaluation/external/manifest.json 中登记: "
                    + provenance.source() + "（用例: " + caseFile + "）");
        }
    }

    @SuppressWarnings("unchecked")
    private Set<String> externalAssetIds() {
        Set<String> cached = externalAssetIds;
        if (cached != null) {
            return cached;
        }
        Path manifest = evaluationRoot.resolve("external/manifest.json");
        if (!Files.exists(manifest)) {
            externalAssetIds = Set.of();
            return externalAssetIds;
        }
        try {
            Map<String, Object> root = mapper.readValue(manifest.toFile(), Map.class);
            Object assets = root.get("assets");
            if (!(assets instanceof List<?> list)) {
                externalAssetIds = Set.of();
                return externalAssetIds;
            }
            Set<String> ids = list.stream()
                    .filter(Map.class::isInstance)
                    .map(Map.class::cast)
                    .map(asset -> asset.get("id"))
                    .filter(String.class::isInstance)
                    .map(String.class::cast)
                    .map(String::trim)
                    .filter(id -> !id.isBlank())
                    .collect(java.util.stream.Collectors.toUnmodifiableSet());
            externalAssetIds = ids;
            return ids;
        } catch (IOException exception) {
            throw new EvalCaseValidationException(null,
                    "无法读取 evaluation/external/manifest.json: " + exception.getMessage());
        }
    }

    private void requireFixture(String caseId, String relativePath, Path caseFile) {
        if (isBlank(relativePath)) {
            throw invalid(caseId, "fixture 路径不能为空");
        }
        Path resolved = evaluationRoot.resolve(relativePath).normalize();
        if (!resolved.startsWith(evaluationRoot)) {
            throw invalid(caseId, "fixture 路径不能越过 evaluation 根目录: " + relativePath);
        }
        if (!Files.exists(resolved)) {
            throw invalid(caseId, "fixture 不存在: " + relativePath + "（用例: " + caseFile + "）");
        }
    }

    private EvalCaseValidationException invalid(String caseId, String message) {
        return new EvalCaseValidationException(caseId, message);
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
