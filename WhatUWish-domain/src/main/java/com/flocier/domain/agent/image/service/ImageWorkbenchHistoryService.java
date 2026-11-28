package com.flocier.domain.agent.image.service;

import com.flocier.domain.agent.image.model.ImageWorkbenchHistoryItem;
import com.flocier.domain.agent.image.model.ImageWorkbenchHistoryPage;
import com.flocier.domain.agent.artifact.content.ArtifactAccessSubject;
import com.flocier.domain.agent.artifact.content.ArtifactContentAccessService;
import com.flocier.domain.agent.artifact.content.ArtifactDeliveryFile;
import com.flocier.domain.agent.ledger.adapter.repository.IArtifactLedgerRepository;
import com.flocier.domain.agent.ledger.adapter.repository.rich.imagegeneration.IImageGenerationExecutionRepository;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionEntity;
import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionSource;
import com.flocier.types.artifact.model.ArtifactAccessState;
import com.flocier.types.artifact.exception.ArtifactContentAccessException;
import com.flocier.types.imagegeneration.exception.WorkbenchImageGenerationException;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.apache.commons.lang3.StringUtils;
import org.springframework.stereotype.Service;

/** 按工作台来源恢复图片创作历史，不读取 Runtime Replay 或 Agent Run。 */
@Service
@RequiredArgsConstructor
public class ImageWorkbenchHistoryService {

    private static final int DEFAULT_PAGE_SIZE = 12;
    private static final int MAX_PAGE_SIZE = 50;

    private final IImageGenerationExecutionRepository executionRepository;
    private final IArtifactLedgerRepository artifactLedgerRepository;
    private final ArtifactContentAccessService artifactContentAccessService;

    /** 分页查询当前会话的工作台创作记录，并按 Artifact 当前状态投影交付能力。 */
    public ImageWorkbenchHistoryPage query(String sessionId, Integer pageNo, Integer pageSize) {
        if (StringUtils.isBlank(sessionId)) {
            throw new WorkbenchImageGenerationException("image_generation_history_invalid", "图片工作台缺少会话标识。");
        }
        int resolvedPageNo = pageNo == null ? 1 : pageNo;
        int resolvedPageSize = pageSize == null ? DEFAULT_PAGE_SIZE : pageSize;
        if (resolvedPageNo < 1 || resolvedPageSize < 1 || resolvedPageSize > MAX_PAGE_SIZE) {
            throw new WorkbenchImageGenerationException("image_generation_history_invalid", "图片工作台历史分页参数不符合约束。");
        }
        long total = executionRepository.countByExecutionSourceAndSession(
                ImageGenerationExecutionSource.WORKBENCH, sessionId);
        int offset = Math.toIntExact((long) (resolvedPageNo - 1) * resolvedPageSize);
        List<ImageWorkbenchHistoryItem> items = executionRepository
                .findPageByExecutionSourceAndSession(
                        ImageGenerationExecutionSource.WORKBENCH, sessionId, offset, resolvedPageSize)
                .stream()
                .map(this::toItem)
                .toList();
        return ImageWorkbenchHistoryPage.builder()
                .sessionId(sessionId)
                .pageNo(resolvedPageNo)
                .pageSize(resolvedPageSize)
                .total(total)
                .hasMore((long) offset + items.size() < total)
                .items(items)
                .build();
    }

    private ImageWorkbenchHistoryItem toItem(ImageGenerationExecutionEntity execution) {
        return ImageWorkbenchHistoryItem.builder()
                .executionId(execution.getImageGenerationExecutionId())
                .status(execution.getStatus())
                .summary(execution.getFinalSummary())
                .mode(execution.getGenerationMode())
                .size(execution.getRequestedSize())
                .requestedCount(execution.getRequestedOutputCount())
                .generatedCount(execution.getGeneratedOutputCount())
                .referenceCount(execution.getReferenceArtifactCount())
                .maskCount(execution.getMaskArtifactCount())
                .usedFallback(execution.getUsedFallback())
                .errorCode(execution.getErrorCode())
                .errorMessage(execution.getErrorMessage())
                .startedAt(execution.getStartedAt())
                .finishedAt(execution.getFinishedAt())
                .artifacts(outputArtifacts(execution.getImageGenerationExecutionId()))
                .build();
    }

    private List<ArtifactDeliveryFile> outputArtifacts(String executionId) {
        return artifactLedgerRepository.findByRunIdsIncludingDeleted(List.of(executionId)).stream()
                .filter(artifact -> "output".equalsIgnoreCase(artifact.getArtifactRole()))
                .map(artifact -> delivery(executionId, artifact))
                .toList();
    }

    private ArtifactDeliveryFile delivery(String executionId, ArtifactLedgerEntity artifact) {
        try {
            return artifactContentAccessService.metadata(
                    executionId, artifact.getArtifactId(), ArtifactAccessSubject.localTrustedSubject());
        } catch (ArtifactContentAccessException exception) {
            return unavailable(artifact, exception.getState());
        }
    }

    /** 物理内容缺失或软删除时不回退到其他读取路径，只降级为不可预览、不可下载。 */
    private ArtifactDeliveryFile unavailable(ArtifactLedgerEntity artifact, ArtifactAccessState state) {
        return new ArtifactDeliveryFile(
                artifact.getArtifactId(),
                artifact.getRunId(),
                artifact.getArtifactName(),
                artifact.getArtifactType(),
                artifact.getMimeType(),
                artifact.getFileSize(),
                artifact.getContentSummary(),
                artifact.getSourceName(),
                state,
                null,
                false,
                false
        );
    }
}
