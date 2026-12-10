package com.flocier.domain.agent.runtime.workspace;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.runtime.agent.AgentContext;
import com.flocier.domain.agent.artifact.content.ArtifactContentLocator;
import com.flocier.domain.agent.artifact.content.ArtifactContentRemover;
import com.flocier.domain.agent.artifact.content.ArtifactContentWriteRequest;
import com.flocier.domain.agent.artifact.content.ArtifactContentWriter;
import com.flocier.domain.agent.artifact.content.ArtifactObjectKeyBuilder;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewDescriptor;
import com.flocier.domain.agent.artifact.content.ArtifactPreviewPolicy;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactLifecycleProbe;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactLifecycleResult;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactLifecycleService;
import com.flocier.domain.agent.runtime.artifact.lifecycle.ArtifactRegistrationCommand;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeDescriptor;
import com.flocier.domain.agent.runtime.artifact.registry.ArtifactRuntimeSource;
import com.flocier.domain.agent.runtime.event.RuntimeEventMapper;
import com.flocier.domain.agent.runtime.event.RuntimeEventPublisher;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.IToolInvocationLedgerRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.ToolInvocationLedgerEntity;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * 工作区产物显式登记入口，统一走 ArtifactLifecycleService。
 * 同 Run 同路径只维护一个逻辑产物：首建、同内容 no-op、内容变化原地更新。
 */
@Service
@Slf4j
public class WorkspaceArtifactRegistrationService {
    @Value("${conversation.files.workspace-max-file-bytes:33554432}")
    private long maxBytes = 32L * 1024 * 1024;
    private final RunWorkspaceService workspace;
    private final ArtifactContentWriter writer;
    private final ArtifactContentRemover remover;
    private final IArtifactLedgerRepository artifacts;
    private final IToolInvocationLedgerRepository invocations;
    private final LedgerRecordingService ledger;
    private final RuntimeEventMapper events;
    private final RuntimeEventPublisher publisher;
    private final ArtifactObjectKeyBuilder keys;
    private final String storageType;
    private final ArtifactLifecycleService lifecycle;

    public WorkspaceArtifactRegistrationService(RunWorkspaceService workspace, ArtifactContentWriter writer,
                                                ArtifactContentRemover remover, IArtifactLedgerRepository artifacts,
                                                IToolInvocationLedgerRepository invocations,
                                                LedgerRecordingService ledger, RuntimeEventMapper events,
                                                RuntimeEventPublisher publisher,
                                                @Value("${artifact.content.write-storage-type:local_artifact_storage}") String storageType,
                                                @Value("${artifact.content.write-prefix:}") String prefix) {
        this.workspace = workspace;
        this.writer = writer;
        this.remover = remover;
        this.artifacts = artifacts;
        this.invocations = invocations;
        this.ledger = ledger;
        this.events = events;
        this.publisher = publisher;
        this.storageType = storageType;
        this.keys = new ArtifactObjectKeyBuilder(prefix);
        this.lifecycle = new ArtifactLifecycleService(ledger);
    }

    public Map<String, Object> register(AgentContext context, Path path, String toolCallId) throws Exception {
        return register(context, path, toolCallId, "workspace_register", "workspace_register");
    }

    public Map<String, Object> registerHostCliOutput(AgentContext context, Path path, String toolCallId) throws Exception {
        workspace.writable(context, workspace.relative(context, path));
        return register(context, path, toolCallId, "host_cli", "host_cli");
    }

    public Map<String, Object> registerCanvasHtml(AgentContext context, Path path, String toolCallId) throws Exception {
        workspace.writable(context, workspace.relative(context, path));
        return register(context, path, toolCallId, "canvas_publish", "canvas_publish");
    }

    public Map<String, Object> registerBrowserScreenshot(AgentContext context, Path path,
                                                          String toolCallId, String toolName) throws Exception {
        if (!"browser".equals(toolName) && !"agent_browser".equals(toolName))
            throw new IllegalArgumentException("不支持的浏览器产物来源");
        workspace.writable(context, workspace.relative(context, path));
        return register(context, path, toolCallId, toolName, toolName);
    }

    private Map<String, Object> register(AgentContext context, Path path, String toolCallId,
                                         String invocationToolName, String sourceName) throws Exception {
        if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) throw new IllegalArgumentException("待登记文件不存在");
        long size = Files.size(path);
        if (size <= 0 || size > maxBytes) throw new IllegalArgumentException("待登记文件为空或超过配置上限");
        String relative = workspace.relative(context, path);
        String runId = context.getAttribute("runId");
        if (runId == null || runId.isBlank()) throw new IllegalArgumentException("Run 身份缺失");
        ToolInvocationLedgerEntity invocation = invocations.findByRunId(runId).stream()
                .filter(item -> toolCallId != null && toolCallId.equals(item.getToolCallId())
                        && invocationToolName.equals(item.getToolName()))
                .findFirst().orElseThrow(() -> new IllegalArgumentException("产物登记缺少可信工具调用"));
        byte[] content = Files.readAllBytes(path);
        String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(content));
        String mime = safeMime(path, content);
        Map<String, Object> metadata = metadata(relative, mime, content);
        String fileName = path.getFileName().toString();
        ArtifactRegistrationCommand base = ArtifactRegistrationCommand.builder()
                .runId(runId)
                .sessionId(context.getSessionId())
                .requestId(context.getRequestId())
                .traceId(context.getTraceId())
                .toolInvocationId(invocation.getToolInvocationId())
                .toolCallId(toolCallId)
                .sourceType(sourceName)
                .sourceId(relative)
                .sourceName(sourceName)
                .artifactRole("output")
                .visibility("visible")
                .artifactType(artifactType(mime, fileName))
                .artifactName(fileName)
                .fileName(fileName)
                .contentSummary("工作区生成文件：" + relative)
                .mimeType(mime)
                .fileSize(size)
                .size(size)
                .fileHash(hash)
                .relativePath(relative)
                .metadata(metadata)
                .build();

        ArtifactLifecycleProbe probe = lifecycle.probe(base);
        if (probe.getExisting() != null && probe.isSameContent()) {
            bindRuntime(context, toolCallId, invocation, probe.getExisting(), metadata);
            return result(probe.getExisting(), relative, false, false, "duplicate");
        }

        String storageVersionId = UUID.nameUUIDFromBytes(("artifact-storage-v1|"
                + probe.getIdentity().artifactId() + "|" + hash).getBytes(StandardCharsets.UTF_8)).toString();
        String key = keys.build(storageVersionId);
        ArtifactContentLocator locator = new ArtifactContentLocator(storageType, key, null);
        ArtifactLifecycleResult result = null;
        try {
            writer.write(ArtifactContentWriteRequest.builder().storageType(storageType).storageKey(key)
                    .content(content).mimeType(mime).build());
            ArtifactRegistrationCommand command = base.toBuilder()
                    .storageType(storageType).storageKey(key).build();
            result = lifecycle.register(command);
            if ("update_conflict".equals(result.getReason())) {
                throw new IllegalStateException("Artifact 版本更新冲突");
            }
            if (result.isCreated()) {
                publishSafely(result.getEntity(), context);
            }
            bindRuntime(context, toolCallId, invocation, result.getEntity(), metadata);
            return result(result.getEntity(), relative, result.isCreated(), result.isUpdated(), result.getReason());
        } catch (Exception failure) {
            if (!referencedByLedger(runId, key)) {
                try { remover.remove(locator); } catch (Exception cleanup) { failure.addSuppressed(cleanup); }
            }
            throw failure;
        }
    }

    private boolean referencedByLedger(String runId, String storageKey) {
        try {
            return artifacts.findByRunId(runId).stream()
                    .anyMatch(item -> item != null && storageKey.equals(item.getStorageKey()));
        } catch (RuntimeException failure) {
            log.warn("workspace artifact cleanup lookup failed, runId={}, errorType={}",
                    runId, failure.getClass().getSimpleName());
            return true;
        }
    }

    private void publishSafely(ArtifactLedgerEntity artifact, AgentContext context) {
        try {
            publisher.publishAfterCommit(events.artifactCreated(artifact, context.getAttribute("agentId")));
        } catch (RuntimeException deliveryFailure) {
            log.warn("产物已登记，但 Live 事件发布失败, artifactId={}", artifact.getArtifactId(), deliveryFailure);
        }
    }

    /** 表格产物登记为 table；PDF/DOCX/其他仍为 file，预览由 metadata 中的 profile 决定。 */
    private static String artifactType(String mime, String fileName) {
        return ArtifactPreviewPolicy.isXlsx(mime, fileName) ? "table" : "file";
    }

    /**
     * T-31：显式登记产物必须进入当前 Run 的 runtime registry，才能参与主产物选择。
     * descriptor 只取自已持久化 entity；重复调用由 registry 按 artifactId/storageKey/路径+hash 合并。
     */
    private void bindRuntime(AgentContext context, String toolCallId, ToolInvocationLedgerEntity invocation,
                             ArtifactLedgerEntity artifact, Map<String, Object> metadata) {
        if (context == null || artifact == null || artifact.getArtifactId() == null) {
            return;
        }
        ArtifactRuntimeSource source = ArtifactRuntimeSource.builder()
                .runId(artifact.getRunId())
                .sessionId(artifact.getSessionId())
                .requestId(artifact.getRequestId())
                .traceId(artifact.getTraceId())
                .toolCallId(toolCallId)
                .toolName(invocation == null ? artifact.getSourceName() : invocation.getToolName())
                .build();
        Long fileSize = artifact.getFileSize() != null ? artifact.getFileSize() : artifact.getSize();
        ArtifactRuntimeDescriptor descriptor = ArtifactRuntimeDescriptor.builder()
                .artifactId(artifact.getArtifactId())
                .name(artifact.getArtifactName())
                .artifactType(artifact.getArtifactType())
                .artifactRole(artifact.getArtifactRole())
                .visibility(artifact.getVisibility())
                .sourceType(artifact.getSourceType())
                .sourceId(artifact.getSourceId())
                .sourceName(artifact.getSourceName())
                .fileName(artifact.getFileName())
                .storageType(artifact.getStorageType())
                .storageRef(artifact.getStorageRef())
                .storageKey(artifact.getStorageKey())
                .downloadUrl(artifact.getDownloadUrl())
                .previewUrl(artifact.getPreviewUrl())
                .contentSummary(artifact.getContentSummary())
                .mimeType(artifact.getMimeType())
                .fileSize(fileSize)
                .fileHash(artifact.getFileHash())
                .metadata(metadata == null ? new LinkedHashMap<>() : new LinkedHashMap<>(metadata))
                .build();
        context.requireArtifactRuntimeRegistry().register(source, descriptor);
    }

    private Map<String, Object> result(ArtifactLedgerEntity artifact, String path,
                                       boolean created, boolean updated, String reason) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("artifactId", artifact.getArtifactId());
        result.put("path", path);
        result.put("name", artifact.getFileName());
        result.put("bytes", artifact.getFileSize());
        result.put("registered", true);
        result.put("created", created);
        result.put("updated", updated);
        result.put("reason", reason);
        return result;
    }

    /** 只有内容校验和预览预算均通过才声明 Reader 类型；否则显式标为仅下载。 */
    private Map<String, Object> metadata(String relative, String mime, byte[] content) {
        ArtifactPreviewDescriptor preview = null;
        if (ArtifactPreviewPolicy.isPreviewableRasterImage(mime)
                && ArtifactPreviewPolicy.matchesRasterSignature(mime, content)) {
            preview = ArtifactPreviewDescriptor.imageV1();
        } else if (ArtifactPreviewPolicy.isPdf(mime, relative)
                && ArtifactPreviewPolicy.matchesPdfSignature(content)) {
            preview = ArtifactPreviewDescriptor.pdfV1();
        } else if (ArtifactPreviewPolicy.isDocx(mime, relative)
                && ArtifactPreviewPolicy.matchesOfficeSignature(content)) {
            preview = ArtifactPreviewDescriptor.docxV1();
        } else if (ArtifactPreviewPolicy.isPptx(mime, relative)
                && ArtifactPreviewPolicy.matchesOfficeSignature(content)) {
            preview = ArtifactPreviewDescriptor.pptxV1();
        } else if (ArtifactPreviewPolicy.isLegacyDoc(mime, relative)
                && ArtifactPreviewPolicy.matchesLegacyDocSignature(content)) {
            preview = ArtifactPreviewDescriptor.legacyDocV1();
        } else if (ArtifactPreviewPolicy.isXlsx(mime, relative)
                && ArtifactPreviewPolicy.matchesOfficeSignature(content)) {
            preview = ArtifactPreviewDescriptor.spreadsheetV1();
        } else if (ArtifactPreviewPolicy.isCsv(mime, relative)
                && content.length <= ArtifactPreviewPolicy.CSV_PREVIEW_LIMIT_BYTES
                && ArtifactPreviewPolicy.isUtf8Text(content)) {
            preview = ArtifactPreviewDescriptor.spreadsheetV1();
        } else if (ArtifactPreviewPolicy.isPlainText(mime)
                && content.length <= ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES
                && ArtifactPreviewPolicy.isUtf8Text(content)) {
            preview = ArtifactPreviewDescriptor.textV1();
        } else if ("text/markdown".equals(mime)
                && content.length <= ArtifactPreviewPolicy.PREVIEW_LIMIT_BYTES
                && ArtifactPreviewPolicy.isUtf8Text(content)) {
            preview = ArtifactPreviewDescriptor.markdownV1();
        } else if ("text/html".equals(mime)
                && content.length <= ArtifactPreviewPolicy.HTML_PREVIEW_LIMIT_BYTES
                && ArtifactPreviewPolicy.isUtf8Text(content)) {
            preview = ArtifactPreviewDescriptor.htmlV1();
        }
        // 显式禁用旧的“只按 .md 扩展名提供 Markdown 预览”兼容回退，防止伪造字节被内联。
        Map<String, Object> metadata = new LinkedHashMap<>();
        metadata.put("workspacePath", relative);
        metadata.put("relativePath", relative);
        metadata.put("preview", Map.of(
                "kind", preview == null ? "download-only" : preview.getKind(),
                "schemaVersion", ArtifactPreviewDescriptor.V1));
        return metadata;
    }

    /** 对可内联的文本和图片核验实际字节；声明与内容不符时使用下载型 MIME。 */
    private String safeMime(Path path, byte[] content) throws Exception {
        String name = path.getFileName().toString().toLowerCase(Locale.ROOT);
        String imageMime = name.endsWith(".png") ? "image/png"
                : name.endsWith(".jpg") || name.endsWith(".jpeg") ? "image/jpeg"
                : name.endsWith(".gif") ? "image/gif"
                : name.endsWith(".webp") ? "image/webp"
                : name.endsWith(".bmp") ? "image/bmp" : null;
        if (imageMime != null) return ArtifactPreviewPolicy.matchesRasterSignature(imageMime, content)
                ? imageMime : "application/octet-stream";
        if (name.endsWith(".md")) return ArtifactPreviewPolicy.isUtf8Text(content)
                ? "text/markdown" : "application/octet-stream";
        if (name.endsWith(".txt") || name.endsWith(".csv")) return ArtifactPreviewPolicy.isUtf8Text(content)
                ? (name.endsWith(".csv") ? "text/csv" : "text/plain") : "application/octet-stream";
        if (name.endsWith(".html") || name.endsWith(".htm")) return ArtifactPreviewPolicy.isUtf8Text(content)
                ? "text/html" : "application/octet-stream";
        if (name.endsWith(".pdf")) return ArtifactPreviewPolicy.matchesPdfSignature(content)
                ? "application/pdf" : "application/octet-stream";
        if (name.endsWith(".docx")) return ArtifactPreviewPolicy.matchesOfficeSignature(content)
                ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/octet-stream";
        if (name.endsWith(".pptx")) return ArtifactPreviewPolicy.matchesOfficeSignature(content)
                ? ArtifactPreviewPolicy.PPTX_MIME : "application/octet-stream";
        if (name.endsWith(".doc")) return ArtifactPreviewPolicy.matchesLegacyDocSignature(content)
                ? ArtifactPreviewPolicy.LEGACY_DOC_MIME : "application/octet-stream";
        if (name.endsWith(".xlsx")) return ArtifactPreviewPolicy.matchesOfficeSignature(content)
                ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/octet-stream";
        String detected = Files.probeContentType(path);
        return detected == null || detected.isBlank() ? "application/octet-stream" : detected;
    }
}
