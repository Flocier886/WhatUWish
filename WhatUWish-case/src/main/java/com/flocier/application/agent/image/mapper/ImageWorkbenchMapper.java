package com.flocier.application.agent.image.mapper;

import com.flocier.application.agent.image.command.ImageWorkbenchCommand;
import com.flocier.application.agent.image.command.ImageWorkbenchUpload;
import com.flocier.application.agent.image.result.ImageWorkbenchArtifactView;
import com.flocier.application.agent.image.result.ImageWorkbenchHistoryItemView;
import com.flocier.application.agent.image.result.ImageWorkbenchHistoryPageView;
import com.flocier.application.agent.image.result.ImageWorkbenchResultView;
import com.flocier.domain.agent.image.model.ImageWorkbenchGenerationCommand;
import com.flocier.domain.agent.image.model.ImageWorkbenchHistoryItem;
import com.flocier.domain.agent.image.model.ImageWorkbenchHistoryPage;
import com.flocier.domain.agent.image.model.ImageWorkbenchResult;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import java.util.List;

/**
 * 图片工作台的用例模型与领域模型转换。
 *
 * <p>只做字段映射，不承载校验、存储或账本语义。</p>
 */
public final class ImageWorkbenchMapper {

    private ImageWorkbenchMapper() {
    }

    /** 把 HTTP 入口命令转换为领域命令；字节内容不做复制或解释。 */
    public static ImageWorkbenchGenerationCommand toDomainCommand(ImageWorkbenchCommand command) {
        if (command == null) {
            return null;
        }
        return ImageWorkbenchGenerationCommand.builder()
                .sessionId(command.getSessionId())
                .executionId(command.getExecutionId())
                .prompt(command.getPrompt())
                .mode(command.getMode())
                .outputFileName(command.getOutputFileName())
                .size(command.getSize())
                .count(command.getCount())
                .references(toDomainUploads(command.getReferences()))
                .masks(toDomainUploads(command.getMasks()))
                .build();
    }

    public static ImageWorkbenchResultView toResultView(ImageWorkbenchResult result) {
        return ImageWorkbenchResultView.builder()
                .executionId(result.getExecutionId())
                .status(result.getStatus())
                .summary(result.getSummary())
                .mode(result.getMode())
                .size(result.getSize())
                .requestedCount(result.getRequestedCount())
                .generatedCount(result.getGeneratedCount())
                .referenceCount(result.getReferenceCount())
                .maskCount(result.getMaskCount())
                .usedFallback(result.getUsedFallback())
                .errorCode(result.getErrorCode())
                .errorMessage(result.getErrorMessage())
                .artifacts(toArtifactViews(result.getArtifacts()))
                .build();
    }

    public static ImageWorkbenchHistoryPageView toHistoryPageView(ImageWorkbenchHistoryPage page) {
        return ImageWorkbenchHistoryPageView.builder()
                .sessionId(page.getSessionId())
                .pageNo(page.getPageNo())
                .pageSize(page.getPageSize())
                .total(page.getTotal())
                .hasMore(page.isHasMore())
                .items(page.getItems().stream().map(ImageWorkbenchMapper::toHistoryItemView).toList())
                .build();
    }

    private static ImageWorkbenchHistoryItemView toHistoryItemView(ImageWorkbenchHistoryItem item) {
        return ImageWorkbenchHistoryItemView.builder()
                .executionId(item.getExecutionId())
                .status(item.getStatus())
                .summary(item.getSummary())
                .mode(item.getMode())
                .size(item.getSize())
                .requestedCount(item.getRequestedCount())
                .generatedCount(item.getGeneratedCount())
                .referenceCount(item.getReferenceCount())
                .maskCount(item.getMaskCount())
                .usedFallback(item.getUsedFallback())
                .errorCode(item.getErrorCode())
                .errorMessage(item.getErrorMessage())
                .startedAt(item.getStartedAt())
                .finishedAt(item.getFinishedAt())
                .artifacts(toArtifactViews(item.getArtifacts()))
                .build();
    }

    private static List<ImageWorkbenchArtifactView> toArtifactViews(List<ArtifactDeliveryFile> values) {
        return values == null ? List.of() : values.stream().map(ImageWorkbenchMapper::toArtifactView).toList();
    }

    private static ImageWorkbenchArtifactView toArtifactView(ArtifactDeliveryFile value) {
        return ImageWorkbenchArtifactView.builder()
                .artifactId(value.getArtifactId())
                .name(value.getName())
                .mimeType(value.getMimeType())
                .size(value.getSize())
                .accessState(value.getAccessState().name())
                .preview(value.getPreview())
                .previewSupported(value.isPreviewSupported())
                .downloadSupported(value.isDownloadSupported())
                .build();
    }

    private static List<com.flocier.domain.agent.image.model.ImageWorkbenchUpload> toDomainUploads(
            List<ImageWorkbenchUpload> values
    ) {
        if (values == null) {
            return List.of();
        }
        return values.stream().map(value -> com.flocier.domain.agent.image.model.ImageWorkbenchUpload.builder()
                .fileName(value.getFileName())
                .declaredMimeType(value.getDeclaredMimeType())
                .content(value.getContent())
                .build()).toList();
    }
}
