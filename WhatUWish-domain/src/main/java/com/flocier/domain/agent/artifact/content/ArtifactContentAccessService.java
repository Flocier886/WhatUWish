package com.flocier.domain.agent.artifact.content;

import com.flocier.domain.agent.artifact.version.ArtifactVersionHistory;
import com.flocier.domain.agent.artifact.view.ArtifactVersionListView;
import com.flocier.types.artifact.exception.ArtifactContentAccessException;
import com.flocier.types.artifact.exception.ArtifactContentStoreException;
import com.flocier.types.artifact.model.ArtifactAccessState;

import com.flocier.domain.agent.file.ConversationFileRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IRunLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.ISessionLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import lombok.RequiredArgsConstructor;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.InputStream;
import java.time.Instant;
import java.util.Map;
import java.util.Objects;

/** 用户文件服务的领域入口：先判定账本与授权，再交给内容存储 Port。 */
@Service
@RequiredArgsConstructor
public class ArtifactContentAccessService {
    private final IArtifactLedgerRepository artifactLedgerRepository;
    private final ArtifactAccessAuthorizer artifactAccessAuthorizer;
    private final ArtifactContentStore artifactContentStore;
    private final IRunLedgerRepository runLedgerRepository;
    private final ISessionLedgerRepository sessionLedgerRepository;
    private final ConversationFileRepository conversationFileRepository;

    /** 会话生命周期开启后，已删除会话下的产物统一按不存在处理。 */
    @Value("${session.lifecycle.enabled:false}")
    private boolean sessionLifecycleEnabled;

    public ArtifactDeliveryFile metadata(String runId, String artifactId, ArtifactAccessSubject subject) {
        ResolvedArtifact resolved = resolve(runId, artifactId, subject);
        try {
            ArtifactStoredContent storedContent = artifactContentStore.inspect(resolved.getLocator());
            return ArtifactDeliveryFileMapper.fromLedger(resolved.getArtifact(), ArtifactAccessState.AVAILABLE,
                    storedContent.getSize(), true);
        } catch (ArtifactContentStoreException ignored) {
            return ArtifactDeliveryFileMapper.fromLedger(resolved.getArtifact(), ArtifactAccessState.UNAVAILABLE,
                    false);
        }
    }

    public ArtifactPreview preview(String runId, String artifactId, ArtifactAccessSubject subject) {
        return preview(runId, artifactId, subject, -1L, -1L);
    }

    public ArtifactPreview preview(String runId, String artifactId, ArtifactAccessSubject subject,
                                   long offset, long length) {
        ResolvedArtifact resolved = resolve(runId, artifactId, subject);
        return previewOf(resolved.getArtifact(), resolved.getLocator(), resolved.getArtifact().getFileHash(),
                false, offset, length);
    }

    private ArtifactPreview previewOf(ArtifactLedgerEntity artifact, ArtifactContentLocator locator,
                                      String fileHash, boolean immutable, long offset, long length) {
        try {
            ArtifactStoredContent storedContent = artifactContentStore.inspect(locator);
            ArtifactPreviewDescriptor preview = ArtifactPreviewPolicy.describe(
                    ArtifactAccessState.AVAILABLE,
                    artifact.getMimeType(),
                    artifact.getFileName(),
                    storedContent.getSize(),
                    ArtifactDeliveryFileMapper.declaredPreview(artifact.getMetadataJson())
            );
            if (preview == null) {
                throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
            }
            if (ArtifactPreviewPolicy.isBinaryPreview(preview)) {
                if (ArtifactPreviewDescriptor.SPREADSHEET_KIND.equals(preview.getKind())
                        && ArtifactPreviewPolicy.isCsv(artifact.getMimeType(), artifact.getFileName())) {
                    byte[] bytes = artifactContentStore.readPreview(locator,
                            Math.toIntExact(ArtifactPreviewPolicy.CSV_PREVIEW_LIMIT_BYTES));
                    if (!ArtifactPreviewPolicy.isUtf8Text(bytes))
                        throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
                    return textPreview(preview, bytes, artifact, fileHash, immutable, offset, length);
                }
                String contentType = ArtifactPreviewPolicy.previewContentType(preview,
                        artifact.getMimeType(), artifact.getFileName());
                // 新增二进制 kind 不能只信 MIME：读取路径至少复核一次头部/完整内容签名。
                if (ArtifactPreviewPolicy.isNewPreviewKind(preview.getKind())
                        && !newKindContentValid(preview, contentType, artifact.getFileName(), locator)) {
                    throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
                }
                long size = storedContent.getSize();
                return ArtifactPreview.binary(preview, contentType,
                        openContent(locator, offset, length), size,
                        ArtifactContentEtag.strong(fileHash, size, artifact.getFileName()), immutable);
            }
            byte[] bytes = artifactContentStore.readPreview(locator,
                    Math.toIntExact(ArtifactPreviewPolicy.textPreviewLimit(preview)));
            if (ArtifactPreviewPolicy.isNewPreviewKind(preview.getKind())
                    && !ArtifactPreviewPolicy.isUtf8Text(bytes)) {
                throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
            }
            return textPreview(preview, bytes, artifact, fileHash, immutable, offset, length);
        } catch (ArtifactContentStoreException exception) {
            throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
        }
    }

    /**
     * 文本预览的 Range 在已读取的预览字节上切片；长度始终报告完整预览正文长度。
     *
     * <p>HTTP 正文直接携带原始字节（{@link ArtifactPreview#getBody()}），不得先按 UTF-8 解码成
     * String 再由 trigger 重编码：区间端点可以落在多字节字符中间，解码会产生 U+FFFD 并改变字节。
     * text 仅保留给既有预览展示调用方，不是 HTTP 正文来源。</p>
     */
    private ArtifactPreview textPreview(ArtifactPreviewDescriptor descriptor, byte[] bytes,
                                        ArtifactLedgerEntity artifact, String fileHash, boolean immutable,
                                        long offset, long length) {
        byte[] body = bytes;
        if (offset >= 0) {
            int start = (int) Math.min(offset, bytes.length);
            int end = (int) Math.min((long) start + length, bytes.length);
            body = java.util.Arrays.copyOfRange(bytes, start, end);
        }
        return ArtifactPreview.text(descriptor, new String(body, java.nio.charset.StandardCharsets.UTF_8), body,
                bytes.length, ArtifactContentEtag.strong(fileHash, bytes.length, artifact.getFileName()), immutable);
    }

    private InputStream openContent(ArtifactContentLocator locator, long offset, long length) {
        return offset < 0
                ? artifactContentStore.openDownload(locator)
                : artifactContentStore.openRange(locator, offset, length);
    }

    /**
     * 新 kind 的读取期内容复核：文本/JSON/SVG/GLTF 读完整内容，媒体与 GLB 只读头部；
     * 校验失败一律按不可用处理，绝不让伪造字节拿到媒体 Content-Type。
     */
    private boolean newKindContentValid(ArtifactPreviewDescriptor preview, String contentType,
                                        String fileName, ArtifactContentLocator locator) {
        int limit = ArtifactPreviewPolicy.previewValidationLimit(preview, fileName);
        byte[] content;
        try {
            if (ArtifactPreviewPolicy.requiresWholeContentValidation(preview, fileName)) {
                content = artifactContentStore.readPreview(locator, limit);
            } else {
                try (InputStream input = artifactContentStore.openDownload(locator)) {
                    content = input.readNBytes(limit);
                }
            }
        } catch (ArtifactContentStoreException exception) {
            throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
        } catch (java.io.IOException exception) {
            return false;
        }
        return ArtifactPreviewPolicy.matchesPreviewContent(preview, contentType, fileName, content);
    }

    public ArtifactDownload download(String runId, String artifactId, ArtifactAccessSubject subject) {
        return download(runId, artifactId, subject, -1L, -1L);
    }

    public ArtifactDownload download(String runId, String artifactId, ArtifactAccessSubject subject,
                                     long offset, long length) {
        ResolvedArtifact resolved = resolve(runId, artifactId, subject);
        return downloadOf(resolved.getArtifact(), resolved.getLocator(), resolved.getArtifact().getFileHash(),
                false, offset, length);
    }

    private ArtifactDownload downloadOf(ArtifactLedgerEntity artifact, ArtifactContentLocator locator,
                                        String fileHash, boolean immutable, long offset, long length) {
        try {
            ArtifactStoredContent storedContent = artifactContentStore.inspect(locator);
            long size = storedContent.getSize();
            InputStream stream = openContent(locator, offset, length);
            return new ArtifactDownload(artifact.getFileName(), artifact.getMimeType(), stream, size,
                    ArtifactContentEtag.strong(fileHash, size, artifact.getFileName()), immutable);
        } catch (ArtifactContentStoreException exception) {
            throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
        }
    }

    /**
     * T-20261212-145：版本列表。访问/归属规则与当前内容一致；
     * 返回模型只含服务端版本句柄，不含 storageKey/hash。
     */
    public ArtifactVersionListView versions(String runId, String artifactId, ArtifactAccessSubject subject) {
        ArtifactLedgerEntity artifact = resolveArtifact(runId, artifactId, subject);
        ArtifactVersionHistory history = ArtifactVersionHistory.from(artifact);
        return ArtifactVersionListView.builder()
                .artifactId(artifact.getArtifactId())
                .currentVersionId(history.currentVersionId())
                .versionCount(history.versionCount())
                .versions(history.versions())
                .build();
    }

    public ArtifactPreview previewVersion(String runId, String artifactId, String versionId,
                                          ArtifactAccessSubject subject) {
        return previewVersion(runId, artifactId, versionId, subject, -1L, -1L);
    }

    public ArtifactPreview previewVersion(String runId, String artifactId, String versionId,
                                          ArtifactAccessSubject subject, long offset, long length) {
        ResolvedVersion version = resolveVersion(runId, artifactId, versionId, subject);
        // 历史快照按 fileHash 内容寻址，可长期私有缓存。
        return previewOf(version.getArtifact(), version.getLocator(), version.getFileHash(), true, offset, length);
    }

    public ArtifactDownload downloadVersion(String runId, String artifactId, String versionId,
                                            ArtifactAccessSubject subject) {
        return downloadVersion(runId, artifactId, versionId, subject, -1L, -1L);
    }

    public ArtifactDownload downloadVersion(String runId, String artifactId, String versionId,
                                            ArtifactAccessSubject subject, long offset, long length) {
        ResolvedVersion version = resolveVersion(runId, artifactId, versionId, subject);
        return downloadOf(version.getArtifact(), version.getLocator(), version.getFileHash(), true, offset, length);
    }

    /**
     * T-20261212-145：把选中的历史快照原子切换为当前内容，并把原当前版本追加进历史（cap 5）。
     *
     * <p>幂等：目标 hash 已是当前内容时为 no-op。写路径复用仓储的 expectedFileHash 乐观校验，
     * 与内容/历史在同一条账本更新中落库；冲突时重读一次再判定，绝不在未校验的情况下覆盖他人更新。
     * 不删除对象、不新增/删除账本行。</p>
     *
     * <p>版本号：写入/恢复把历史快照的 {@code versionNo} 回填并持久化，当前版本号推进到单调下一号，
     * 因此 cap 淘汰最旧历史后保留版本的 {@code ver-<versionNo>-<hash12>} 句柄不漂移。</p>
     *
     * <p>来源语义：恢复后的 {@code provenance.toolCallId/sourceName} 描述被恢复内容最初由哪次调用/
     * 哪个工具产生（取目标历史快照），不是恢复动作本身的 ID；恢复动作不发事件、不生成新调用 ID。
     * 目标快照缺失这些字段时返回 {@code null}，绝不回填当前版本的调用 ID 或来源工具名。</p>
     */
    public ArtifactLedgerEntity restoreVersion(String runId, String artifactId, String versionId,
                                               ArtifactAccessSubject subject) {
        ArtifactLedgerEntity base = resolveArtifact(runId, artifactId, subject);
        for (int attempt = 0; attempt < 2; attempt++) {
            ArtifactVersionHistory history = ArtifactVersionHistory.from(base);
            ArtifactVersionHistory.Resolution resolution = history.resolve(versionId);
            if (resolution.getStatus() == ArtifactVersionHistory.Status.NOT_FOUND) {
                throw new ArtifactContentAccessException(ArtifactAccessState.NOT_FOUND, "VERSION_NOT_FOUND");
            }
            if (resolution.getStatus() == ArtifactVersionHistory.Status.STALE) {
                throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE, "VERSION_STALE");
            }
            ArtifactVersionHistory.Entry target = resolution.getEntry();
            if (target.isCurrent() || Objects.equals(base.getFileHash(), target.getFileHash())) {
                return base;
            }
            if (StringUtils.isBlank(target.getStorageKey())) {
                throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE,
                        "VERSION_STORAGE_UNAVAILABLE");
            }
            // 恢复动作本身不生成新的调用 ID：新当前版本号单调推进，旧当前按持久化 versionNo 入历史；
            // 恢复后的 provenance.toolCallId/sourceName 描述被恢复内容最初由哪次调用/工具产生。
            Map<String, Object> ext = ArtifactVersionHistory.appendVersion(base.getExt(),
                    ArtifactVersionHistory.snapshotOf(base));
            ArtifactLedgerEntity restored = restoredEntity(base, target, ext);
            if (artifactLedgerRepository.updateArtifact(restored, base.getFileHash())) {
                return artifactLedgerRepository.findByArtifactId(artifactId).orElse(restored);
            }
            // 0 行：他人已更新。重新做完整访问/归属校验后再判定一次，避免覆盖或越权。
            base = resolveArtifact(runId, artifactId, subject);
        }
        throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE, "VERSION_CONFLICT");
    }

    private ArtifactLedgerEntity restoredEntity(ArtifactLedgerEntity base, ArtifactVersionHistory.Entry target,
                                                Map<String, Object> ext) {
        Long size = target.getSize() != null ? target.getSize()
                : (base.getFileSize() != null ? base.getFileSize() : base.getSize());
        // 语义：恢复后的 provenance.toolCallId/sourceName 是目标历史快照的原始产生调用/来源工具，
        // 不是恢复动作；快照缺失时为 null，绝不回填当前版本的调用 ID 或来源工具名（不伪造归属）。
        String toolCallId = StringUtils.trimToNull(target.getToolCallId());
        String sourceName = StringUtils.trimToNull(target.getSourceToolName());
        return ArtifactLedgerEntity.builder()
                .artifactId(base.getArtifactId())
                .runId(base.getRunId())
                .sessionId(base.getSessionId())
                .requestId(base.getRequestId())
                .traceId(base.getTraceId())
                .toolInvocationId(base.getToolInvocationId())
                .toolCallId(toolCallId)
                .artifactRole(base.getArtifactRole())
                .visibility(base.getVisibility())
                .sourceType(base.getSourceType())
                .sourceId(base.getSourceId())
                .sourceName(sourceName)
                .artifactType(base.getArtifactType())
                .artifactName(base.getArtifactName())
                .fileName(base.getFileName())
                .storageType(base.getStorageType())
                // 历史快照只保存 storageKey；切换后 storageRef 与之一致，避免两个定位列分叉。
                .storageRef(target.getStorageKey())
                .storageKey(target.getStorageKey())
                .downloadUrl(base.getDownloadUrl())
                .previewUrl(base.getPreviewUrl())
                .contentSummary(base.getContentSummary())
                .mimeType(base.getMimeType())
                .size(size)
                .fileSize(size)
                .fileHash(target.getFileHash())
                .metadataJson(base.getMetadataJson())
                .deleted(base.getDeleted())
                .idempotencyKey(base.getIdempotencyKey())
                .ext(ext)
                .createdAt(base.getCreatedAt())
                .updatedAt(Instant.now())
                .build();
    }

    private ResolvedVersion resolveVersion(String runId, String artifactId, String versionId,
                                           ArtifactAccessSubject subject) {
        ArtifactLedgerEntity artifact = resolveArtifact(runId, artifactId, subject);
        ArtifactVersionHistory.Resolution resolution = ArtifactVersionHistory.from(artifact).resolve(versionId);
        if (resolution.getStatus() == ArtifactVersionHistory.Status.NOT_FOUND) {
            throw new ArtifactContentAccessException(ArtifactAccessState.NOT_FOUND, "VERSION_NOT_FOUND");
        }
        if (resolution.getStatus() == ArtifactVersionHistory.Status.STALE) {
            throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE, "VERSION_STALE");
        }
        ArtifactVersionHistory.Entry entry = resolution.getEntry();
        ArtifactContentLocator locator = new ArtifactContentLocator(artifact.getStorageType(),
                entry.getStorageKey(), null);
        if (locator.isEmpty()) {
            throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE,
                    "VERSION_STORAGE_UNAVAILABLE");
        }
        return new ResolvedVersion(artifact, locator, entry.getFileHash());
    }

    private ResolvedArtifact resolve(String runId, String artifactId, ArtifactAccessSubject subject) {
        ArtifactLedgerEntity artifact = resolveArtifact(runId, artifactId, subject);
        ArtifactContentLocator locator = new ArtifactContentLocator(artifact.getStorageType(),
                artifact.getStorageKey(), artifact.getStorageRef());
        if (locator.isEmpty()) {
            throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
        }
        return new ResolvedArtifact(artifact, locator);
    }

    /** 账本存在性、交付型、归属与归档校验；不要求当前内容 locator 完备（历史版本可独立定位）。 */
    private ArtifactLedgerEntity resolveArtifact(String runId, String artifactId, ArtifactAccessSubject subject) {
        if (StringUtils.isBlank(runId) || StringUtils.isBlank(artifactId)) {
            throw new ArtifactContentAccessException(ArtifactAccessState.NOT_FOUND);
        }
        ArtifactLedgerEntity artifact = artifactLedgerRepository.findByRunId(runId).stream()
                .filter(item -> artifactId.equals(item.getArtifactId())).findFirst()
                .orElseThrow(() -> new ArtifactContentAccessException(ArtifactAccessState.NOT_FOUND));
        if (!deliverable(artifact)) {
            throw new ArtifactContentAccessException(ArtifactAccessState.NOT_FOUND);
        }
        if (!artifactAccessAuthorizer.isAllowed(subject, artifact, runId, ownerUserId(artifact, runId))) {
            throw new ArtifactContentAccessException(ArtifactAccessState.FORBIDDEN);
        }
        if (sessionLifecycleEnabled && sessionDeleted(artifact, runId)) {
            throw new ArtifactContentAccessException(ArtifactAccessState.NOT_FOUND);
        }
        return artifact;
    }

    /**
     * 归属由 run → session 推导：Run 优先，会话兜底；两者都空表示升级前的历史数据。
     *
     * <p>图片工作台的产物没有 Run，Artifact 自身登记的 sessionId 就是归属来源；
     * 只建了文件会话、尚未产生 Run 的会话再由文件会话归属兜底，避免把用户自己的
     * 工作台产物误判为空归属历史。</p>
     */
    private String ownerUserId(ArtifactLedgerEntity artifact, String runId) {
        // 与全局产物库共用同一归属解析，避免两条访问路径出现口径漂移。
        return ArtifactOwnership.ownerUserId(artifact, runLedgerRepository, sessionLedgerRepository,
                conversationFileRepository);
    }

    /** 已删除会话下的产物不再可读；会话来源优先 Run，工作台产物用 Artifact 登记的会话。 */
    private boolean sessionDeleted(ArtifactLedgerEntity artifact, String runId) {
        return ArtifactOwnership.sessionDeleted(artifact, runLedgerRepository, sessionLedgerRepository,
                sessionLifecycleEnabled);
    }

    private boolean deliverable(ArtifactLedgerEntity artifact) {
        return artifact != null && !Integer.valueOf(1).equals(artifact.getDeleted())
                && "visible".equalsIgnoreCase(artifact.getVisibility())
                && "output".equalsIgnoreCase(artifact.getArtifactRole())
                && !"llm_response".equalsIgnoreCase(artifact.getArtifactType())
                && !"tool_result".equalsIgnoreCase(artifact.getArtifactType())
                && !"inline_summary".equalsIgnoreCase(artifact.getStorageType());
    }

    @lombok.Value
    private static class ResolvedArtifact {
        ArtifactLedgerEntity artifact;
        ArtifactContentLocator locator;
    }

    @lombok.Value
    private static class ResolvedVersion {
        ArtifactLedgerEntity artifact;
        ArtifactContentLocator locator;
        String fileHash;
    }

    /**
     * 下载交付：size 为完整对象长度，etag 为强校验值；offset 为空表示整包，
     * 否则 stream 只暴露请求区间。immutable 仅用于历史快照/内容寻址对象。
     */
    @lombok.Value
    public static class ArtifactDownload {
        String fileName;
        String mimeType;
        InputStream stream;
        long size;
        String etag;
        boolean immutable;

        public ArtifactDownload(String fileName, String mimeType, InputStream stream) {
            this(fileName, mimeType, stream, -1L, null, false);
        }

        public ArtifactDownload(String fileName, String mimeType, InputStream stream, long size, String etag,
                                boolean immutable) {
            this.fileName = fileName;
            this.mimeType = mimeType;
            this.stream = stream;
            this.size = size;
            this.etag = etag;
            this.immutable = immutable;
        }
    }

    /** 预览交付：size/etag 描述本次响应正文，immutable 仅用于历史快照。 */
    @lombok.Value
    public static class ArtifactPreview {
        ArtifactPreviewDescriptor descriptor;
        String mimeType;
        String text;
        /**
         * HTTP 正文的原始字节。Range 场景下就是存储预览字节的 {@code bytes[start, end]}，
         * 不得由 {@link #getText()} 重编码得到；完整 GET 亦直接使用该数组，避免截断在
         * 多字节字符中间时 Content-Length 与正文不一致。
         */
        byte[] body;
        InputStream stream;
        long size;
        String etag;
        boolean immutable;

        public static ArtifactPreview text(ArtifactPreviewDescriptor descriptor, String text) {
            byte[] bytes = text.getBytes(java.nio.charset.StandardCharsets.UTF_8);
            return text(descriptor, bytes.length, null, false, text, bytes);
        }

        public static ArtifactPreview text(ArtifactPreviewDescriptor descriptor, String text, long size,
                                           String etag, boolean immutable) {
            return text(descriptor, size, etag, immutable, text,
                    text == null ? new byte[0] : text.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        }

        /** 字节保真入口：body 是存储字节（或其一维区间），随响应原样写出。 */
        public static ArtifactPreview text(ArtifactPreviewDescriptor descriptor, String text, byte[] body,
                                           long size, String etag, boolean immutable) {
            return new ArtifactPreview(descriptor, "text/plain", text, body, null, size, etag, immutable);
        }

        private static ArtifactPreview text(ArtifactPreviewDescriptor descriptor, long size, String etag,
                                            boolean immutable, String text, byte[] body) {
            return new ArtifactPreview(descriptor, "text/plain", text, body, null, size, etag, immutable);
        }

        public static ArtifactPreview binary(ArtifactPreviewDescriptor descriptor, String mimeType, InputStream stream) {
            return binary(descriptor, mimeType, stream, -1L, null, false);
        }

        public static ArtifactPreview binary(ArtifactPreviewDescriptor descriptor, String mimeType, InputStream stream,
                                             long size, String etag, boolean immutable) {
            return new ArtifactPreview(descriptor, mimeType, null, null, stream, size, etag, immutable);
        }

        public boolean isBinary() { return stream != null; }
    }
}
