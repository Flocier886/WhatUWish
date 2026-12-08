package com.flocier.domain.agent.runtime.artifact.read;

import com.flocier.domain.agent.artifact.ArtifactAlias;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import java.util.List;
import java.util.Locale;
import lombok.RequiredArgsConstructor;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Service;

/** Agent 正文读取的账本授权与内部 locator 解析边界。 */
@Service
@RequiredArgsConstructor
public class ArtifactReadAccessResolver {

    private static final long MAX_READABLE_ARTIFACT_BYTES = 2L * 1024L * 1024L;
    private static final List<String> TEXT_MIME_TYPES = List.of(
            "text/plain", "text/markdown", "text/x-markdown", "text/html", "text/csv", "application/csv"
    );
    private static final List<String> TEXT_SUFFIXES = List.of(".md", ".markdown", ".txt", ".html", ".htm", ".csv");

    private final IArtifactLedgerRepository artifactLedgerRepository;

    public ArtifactLedgerEntity resolve(AgentContext context, String artifactId) {
        if (context == null || StringUtils.isBlank(context.getSessionId())) {
            throw new ArtifactReadAccessException("artifact_read_context_invalid", "当前运行上下文不完整，无法读取产物。");
        }
        if (StringUtils.isBlank(artifactId)) {
            throw new ArtifactReadAccessException("artifact_read_invalid_argument", "请提供要读取的产物别名。");
        }
        String resolvedId = resolveAliasReference(context, artifactId);

        ArtifactLedgerEntity artifact = artifactLedgerRepository.findByArtifactId(resolvedId)
                .orElseThrow(() -> new ArtifactReadAccessException(
                        "artifact_read_not_found", "指定的产物不存在或当前不可访问。"
                ));
        if (!context.getSessionId().equals(artifact.getSessionId())
                || Integer.valueOf(1).equals(artifact.getDeleted())
                || !"visible".equalsIgnoreCase(artifact.getVisibility())
                || !("output".equalsIgnoreCase(artifact.getArtifactRole()) || isWebFetchSource(artifact))) {
            throw new ArtifactReadAccessException("artifact_read_forbidden", "指定的 Artifact 不属于当前可访问运行。");
        }

        Long size = artifact.getFileSize() == null ? artifact.getSize() : artifact.getFileSize();
        if (size == null || size < 0 || size > MAX_READABLE_ARTIFACT_BYTES || !isSupportedText(artifact)) {
            throw new ArtifactReadAccessException("artifact_read_unsupported", "当前 Artifact 不是可读取的文本交付文件。");
        }
        if (StringUtils.isAnyBlank(artifact.getStorageType(), artifact.getStorageKey())) {
            throw new ArtifactReadAccessException("artifact_read_unavailable", "当前 Artifact 的存储内容不可用。");
        }
        return artifact;
    }

    /** 供 report/image 等受控输入复用：非别名原样返回；别名只在当前 Run 解析。 */
    public String resolveAliasReference(AgentContext context, String reference) {
        if (!ArtifactAlias.isAlias(reference)) {
            return reference;
        }
        Object runIdValue = context == null ? null : context.getAttribute("runId");
        String runId = runIdValue == null ? null : String.valueOf(runIdValue);
        if (StringUtils.isBlank(runId)) {
            throw new ArtifactReadAccessException("artifact_read_context_invalid",
                    "当前运行上下文缺少 runId，无法解析产物别名。");
        }
        List<ArtifactLedgerEntity> matches = artifactLedgerRepository.findByRunId(runId).stream()
                .filter(item -> reference.equals(ArtifactAlias.of(item.getArtifactId())))
                .toList();
        if (matches.size() > 1) {
            throw new ArtifactReadAccessException("artifact_read_invalid_argument",
                    "产物别名不唯一，请在当前运行内重新获取产物引用。");
        }
        if (matches.isEmpty()) {
            throw new ArtifactReadAccessException("artifact_read_not_found",
                    "指定的产物别名不存在或不属于当前运行。");
        }
        return matches.get(0).getArtifactId();
    }

    private boolean isSupportedText(ArtifactLedgerEntity artifact) {
        String mime = StringUtils.defaultString(artifact.getMimeType()).split(";", 2)[0].trim().toLowerCase(Locale.ROOT);
        String fileName = StringUtils.defaultString(artifact.getFileName()).toLowerCase(Locale.ROOT);
        return TEXT_MIME_TYPES.contains(mime) || TEXT_SUFFIXES.stream().anyMatch(fileName::endsWith);
    }

    private boolean isWebFetchSource(ArtifactLedgerEntity artifact) {
        return "source".equalsIgnoreCase(artifact.getArtifactRole())
                && "web_page".equalsIgnoreCase(artifact.getArtifactType())
                && "web_fetch".equalsIgnoreCase(artifact.getSourceType())
                && "web_fetch".equalsIgnoreCase(artifact.getSourceName());
    }
}
