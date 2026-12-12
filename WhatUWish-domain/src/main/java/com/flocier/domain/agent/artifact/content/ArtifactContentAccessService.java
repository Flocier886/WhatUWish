package com.flocier.domain.agent.artifact.content;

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
        ResolvedArtifact resolved = resolve(runId, artifactId, subject);
        try {
            ArtifactStoredContent storedContent = artifactContentStore.inspect(resolved.getLocator());
            ArtifactPreviewDescriptor preview = ArtifactPreviewPolicy.describe(
                    ArtifactAccessState.AVAILABLE,
                    resolved.getArtifact().getMimeType(),
                    resolved.getArtifact().getFileName(),
                    storedContent.getSize(),
                    ArtifactDeliveryFileMapper.declaredPreview(resolved.getArtifact().getMetadataJson())
            );
            if (preview == null) {
                throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
            }
            if (ArtifactPreviewPolicy.isBinaryPreview(preview)) {
                if (ArtifactPreviewDescriptor.SPREADSHEET_KIND.equals(preview.getKind())
                        && ArtifactPreviewPolicy.isCsv(resolved.getArtifact().getMimeType(), resolved.getArtifact().getFileName())) {
                    byte[] bytes = artifactContentStore.readPreview(resolved.getLocator(),
                            Math.toIntExact(ArtifactPreviewPolicy.CSV_PREVIEW_LIMIT_BYTES));
                    if (!ArtifactPreviewPolicy.isUtf8Text(bytes))
                        throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
                    return ArtifactPreview.text(preview, new String(bytes, java.nio.charset.StandardCharsets.UTF_8));
                }
                String contentType = ArtifactPreviewPolicy.previewContentType(preview,
                        resolved.getArtifact().getMimeType(), resolved.getArtifact().getFileName());
                // 新增二进制 kind 不能只信 MIME：读取路径至少复核一次头部/完整内容签名。
                if (ArtifactPreviewPolicy.isNewPreviewKind(preview.getKind())
                        && !newKindContentValid(preview, contentType, resolved.getArtifact().getFileName(),
                        resolved.getLocator())) {
                    throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
                }
                return ArtifactPreview.binary(preview, contentType,
                        artifactContentStore.openDownload(resolved.getLocator()));
            }
            byte[] bytes = artifactContentStore.readPreview(resolved.getLocator(),
                    Math.toIntExact(ArtifactPreviewPolicy.textPreviewLimit(preview)));
            if (ArtifactPreviewPolicy.isNewPreviewKind(preview.getKind())
                    && !ArtifactPreviewPolicy.isUtf8Text(bytes)) {
                throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
            }
            return ArtifactPreview.text(preview, new String(bytes, java.nio.charset.StandardCharsets.UTF_8));
        } catch (ArtifactContentStoreException exception) {
            throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
        }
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
        ResolvedArtifact resolved = resolve(runId, artifactId, subject);
        try {
            InputStream stream = artifactContentStore.openDownload(resolved.getLocator());
            return new ArtifactDownload(resolved.getArtifact().getFileName(), resolved.getArtifact().getMimeType(), stream);
        } catch (ArtifactContentStoreException exception) {
            throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
        }
    }

    private ResolvedArtifact resolve(String runId, String artifactId, ArtifactAccessSubject subject) {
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
        ArtifactContentLocator locator = new ArtifactContentLocator(artifact.getStorageType(),
                artifact.getStorageKey(), artifact.getStorageRef());
        if (locator.isEmpty()) {
            throw new ArtifactContentAccessException(ArtifactAccessState.UNAVAILABLE);
        }
        return new ResolvedArtifact(artifact, locator);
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
    public static class ArtifactDownload {
        String fileName;
        String mimeType;
        InputStream stream;
    }

    @lombok.Value
    public static class ArtifactPreview {
        ArtifactPreviewDescriptor descriptor;
        String mimeType;
        String text;
        InputStream stream;

        public static ArtifactPreview text(ArtifactPreviewDescriptor descriptor, String text) {
            return new ArtifactPreview(descriptor, "text/plain", text, null);
        }

        public static ArtifactPreview binary(ArtifactPreviewDescriptor descriptor, String mimeType, InputStream stream) {
            return new ArtifactPreview(descriptor, mimeType, null, stream);
        }

        public boolean isBinary() { return stream != null; }
    }
}
