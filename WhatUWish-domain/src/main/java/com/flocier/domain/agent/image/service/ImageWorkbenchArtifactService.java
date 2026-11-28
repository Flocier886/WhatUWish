package com.flocier.domain.agent.image.service;

import com.alibaba.fastjson.JSON;
import com.flocier.domain.agent.image.model.ImageWorkbenchGenerationCommand;
import com.flocier.domain.agent.image.model.ImageWorkbenchUpload;
import com.flocier.domain.agent.image.policy.ImageWorkbenchPolicy;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.ImageGenerationInputArtifactDescriptor;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationStreamEvent;
import com.flocier.domain.agent.artifact.content.ArtifactAccessSubject;
import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.ArtifactContentWriteRequest;
import com.flocier.domain.agent.artifact.content.ArtifactContentWriter;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.artifact.content.ArtifactObjectKeyBuilder;
import com.flocier.domain.agent.artifact.content.ArtifactStoredContent;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionEntity;
import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionInputArtifactEntity;
import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionSource;
import com.flocier.domain.agent.ledger.service.LedgerRecordingService;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.types.imagegeneration.exception.WorkbenchImageGenerationException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * 图片工作台的 Artifact 协作：把上传内容登记为 input Artifact，
 * 把 Python 返回的输出描述符登记为 output Artifact。
 *
 * <p>它只使用 Artifact Content Port 与 Ledger Recording Service，不感知 HTTP 或运行时协议。</p>
 */
@Service
public class ImageWorkbenchArtifactService {

    /** 工作台产物在账本中的来源名。 */
    public static final String SOURCE_NAME = "image_generation_workbench";

    private final ArtifactContentWriter artifactContentWriter;
    private final ArtifactContentAccessService artifactContentAccessService;
    private final LedgerRecordingService ledgerRecordingService;
    private final String writeStorageType;
    private final ArtifactObjectKeyBuilder objectKeyBuilder;

    public ImageWorkbenchArtifactService(
            ArtifactContentWriter artifactContentWriter,
            ArtifactContentAccessService artifactContentAccessService,
            LedgerRecordingService ledgerRecordingService,
            @Value("${artifact.content.write.storage-type:local_artifact_storage}") String writeStorageType,
            @Value("${artifact.content.write.prefix:}") String writePrefix
    ) {
        this.artifactContentWriter = artifactContentWriter;
        this.artifactContentAccessService = artifactContentAccessService;
        this.ledgerRecordingService = ledgerRecordingService;
        this.writeStorageType = writeStorageType;
        this.objectKeyBuilder = new ArtifactObjectKeyBuilder(writePrefix);
    }

    /**
     * 依次保存参考图与遮罩图，并生成输入 Artifact 关系。
     *
     * <p>返回的描述符交给 Python 启动请求，关系交给执行投影仓储。</p>
     */
    public PersistedInputs persistInputs(
            ImageGenerationExecutionEntity execution,
            ImageWorkbenchGenerationCommand command,
            Instant createdAt
    ) {
        List<ImageGenerationInputArtifactDescriptor> references = new ArrayList<>();
        List<ImageGenerationInputArtifactDescriptor> masks = new ArrayList<>();
        List<ImageGenerationExecutionInputArtifactEntity> relations = new ArrayList<>();
        persistRole(execution, ImageWorkbenchPolicy.uploads(command.getReferences()), "reference", createdAt, references, relations);
        persistRole(execution, ImageWorkbenchPolicy.uploads(command.getMasks()), "mask", createdAt, masks, relations);
        return new PersistedInputs(List.copyOf(references), List.copyOf(masks), List.copyOf(relations));
    }

    /**
     * 把 artifact_created 事件中的输出描述符登记为 visible/output Artifact，
     * 并返回可交给前端的受控交付元数据。
     */
    public ArtifactDeliveryFile registerOutput(ImageGenerationExecutionEntity execution, ImageGenerationStreamEvent event) {
        if (event == null || !"artifact_created".equals(event.getPhase())) {
            throw new WorkbenchImageGenerationException("image_generation_artifact_invalid", "图片生成未返回有效输出 Artifact。");
        }
        Object raw = event.getData() == null ? null : event.getData().get("artifact");
        if (!(raw instanceof Map<?, ?> descriptor)) {
            throw new WorkbenchImageGenerationException("image_generation_artifact_invalid", "图片生成未返回有效输出 Artifact。");
        }
        String artifactId = text(descriptor, "artifactId");
        String storageType = text(descriptor, "storageType");
        String storageKey = text(descriptor, "storageKey");
        String storageRef = text(descriptor, "storageRef");
        String mimeType = text(descriptor, "mimeType");
        Long fileSize = longValue(descriptor.get("fileSize"));
        if (StringUtils.isAnyBlank(artifactId, storageType, storageKey, storageRef, mimeType)
                || fileSize == null || fileSize < 0) {
            throw new WorkbenchImageGenerationException("image_generation_artifact_invalid", "图片生成输出 Artifact 描述不完整。");
        }
        Instant now = Instant.now();
        ArtifactLedgerEntity artifact = ArtifactLedgerEntity.builder()
                .artifactId(artifactId)
                .runId(execution.getImageGenerationExecutionId())
                .sessionId(execution.getSessionId())
                .requestId(execution.getRequestId())
                .traceId(execution.getImageGenerationExecutionId())
                .artifactRole("output")
                .visibility("visible")
                .sourceType(firstNonBlank(text(descriptor, "sourceType"), "python_artifact"))
                .sourceId(artifactId)
                .sourceName(firstNonBlank(text(descriptor, "sourceName"), SOURCE_NAME))
                .artifactType(firstNonBlank(text(descriptor, "artifactType"), "image"))
                .artifactName(firstNonBlank(text(descriptor, "name"), text(descriptor, "fileName")))
                .fileName(firstNonBlank(text(descriptor, "fileName"), text(descriptor, "name")))
                .storageType(storageType)
                .storageKey(storageKey)
                .storageRef(storageRef)
                .contentSummary(ImageWorkbenchPolicy.limit(text(descriptor, "contentSummary"), ImageWorkbenchPolicy.SUMMARY_LIMIT))
                .mimeType(mimeType)
                .size(fileSize)
                .fileSize(fileSize)
                .fileHash(text(descriptor, "fileHash"))
                .metadataJson(metadataJson(descriptor.get("metadata")))
                .deleted(0)
                .idempotencyKey("workbench-output:" + execution.getImageGenerationExecutionId() + ":" + artifactId)
                .createdAt(now)
                .updatedAt(now)
                .ext(Map.of("executionSource", ImageGenerationExecutionSource.WORKBENCH, "executionId", execution.getImageGenerationExecutionId()))
                .build();
        if (ledgerRecordingService.recordArtifact(artifact) == null) {
            throw new WorkbenchImageGenerationException("image_generation_artifact_record_failed", "图片生成输出 Artifact 登记失败。");
        }
        ArtifactDeliveryFile delivery = artifactContentAccessService.metadata(
                execution.getImageGenerationExecutionId(), artifactId, ArtifactAccessSubject.localTrustedSubject());
        if (delivery.getAccessState() != ArtifactAccessState.AVAILABLE) {
            throw new WorkbenchImageGenerationException("image_generation_artifact_unavailable", "图片生成结果当前不可交付。");
        }
        return delivery;
    }

    private void persistRole(
            ImageGenerationExecutionEntity execution,
            List<ImageWorkbenchUpload> inputs,
            String role,
            Instant createdAt,
            List<ImageGenerationInputArtifactDescriptor> descriptors,
            List<ImageGenerationExecutionInputArtifactEntity> relations
    ) {
        for (int index = 0; index < inputs.size(); index++) {
            ImageWorkbenchUpload input = inputs.get(index);
            String artifactId = UUID.randomUUID().toString();
            String mimeType = ImageWorkbenchPolicy.detectedMime(input.getContent());
            String storageKey = objectKeyBuilder.build(artifactId);
            ArtifactStoredContent stored = artifactContentWriter.write(ArtifactContentWriteRequest.builder()
                    .storageType(writeStorageType)
                    .storageKey(storageKey)
                    .mimeType(mimeType)
                    .content(input.getContent())
                    .build());
            if (stored == null || stored.getSize() != input.getContent().length) {
                throw new WorkbenchImageGenerationException("image_generation_input_store_failed", "图片输入存储确认失败。");
            }
            String fileName = ImageWorkbenchPolicy.safeFileName(input.getFileName(), mimeType, index);
            ArtifactLedgerEntity artifact = ArtifactLedgerEntity.builder()
                    .artifactId(artifactId)
                    .runId(execution.getImageGenerationExecutionId())
                    .sessionId(execution.getSessionId())
                    .requestId(execution.getRequestId())
                    .traceId(execution.getImageGenerationExecutionId())
                    .artifactRole("input")
                    .visibility("internal")
                    .sourceType("user_upload")
                    .sourceId(SOURCE_NAME + ":" + role + ":" + index)
                    .sourceName(SOURCE_NAME)
                    .artifactType("image")
                    .artifactName(fileName)
                    .fileName(fileName)
                    .storageType(writeStorageType)
                    .storageKey(storageKey)
                    .storageRef("local_artifact_storage".equals(writeStorageType) ? storageKey : null)
                    .mimeType(mimeType)
                    .size(stored.getSize())
                    .fileSize(stored.getSize())
                    .fileHash(ImageWorkbenchPolicy.sha256(input.getContent()))
                    .deleted(0)
                    .idempotencyKey("workbench-input:" + execution.getImageGenerationExecutionId() + ":" + role + ":" + index)
                    .createdAt(createdAt)
                    .updatedAt(createdAt)
                    .ext(Map.of("inputRole", role, "inputOrder", index, "uploadChannel", SOURCE_NAME))
                    .build();
            if (ledgerRecordingService.recordArtifact(artifact) == null) {
                throw new WorkbenchImageGenerationException("image_generation_input_record_failed", "图片输入 Artifact 登记失败。");
            }
            descriptors.add(ImageGenerationInputArtifactDescriptor.builder()
                    .artifactId(artifactId)
                    .fileName(fileName)
                    .mimeType(mimeType)
                    .fileSize(stored.getSize())
                    .storageType(writeStorageType)
                    .storageKey(storageKey)
                    .role(role)
                    .build());
            relations.add(ImageGenerationExecutionInputArtifactEntity.builder()
                    .imageGenerationExecutionId(execution.getImageGenerationExecutionId())
                    .artifactId(artifactId)
                    .inputRole(role)
                    .inputOrder(index)
                    .createdAt(createdAt)
                    .build());
        }
    }

    private String metadataJson(Object metadata) {
        return metadata instanceof Map<?, ?> values && !values.isEmpty() ? JSON.toJSONString(values) : null;
    }

    private String text(Map<?, ?> values, String key) {
        Object value = values.get(key);
        return value == null ? null : String.valueOf(value);
    }

    private Long longValue(Object value) {
        try {
            return value == null ? null : value instanceof Number number ? number.longValue() : Long.valueOf(String.valueOf(value));
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    private String firstNonBlank(String first, String fallback) {
        return StringUtils.isNotBlank(first) ? first : fallback;
    }

    /** 一次输入持久化的结果：参考图、遮罩图描述符与执行关系。 */
    public record PersistedInputs(
            List<ImageGenerationInputArtifactDescriptor> references,
            List<ImageGenerationInputArtifactDescriptor> masks,
            List<ImageGenerationExecutionInputArtifactEntity> relations
    ) { }
}
