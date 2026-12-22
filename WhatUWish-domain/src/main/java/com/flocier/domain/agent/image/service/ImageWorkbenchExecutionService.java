package com.flocier.domain.agent.image.service;

import com.flocier.domain.agent.image.model.ImageWorkbenchGenerationCommand;
import com.flocier.domain.agent.image.model.ImageWorkbenchStatuses;
import com.flocier.domain.agent.image.model.ImageWorkbenchUpload;
import com.flocier.domain.agent.image.policy.ImageWorkbenchPolicy;
import com.flocier.domain.agent.runtime.agent.tool.rich.imagegeneration.protocol.ImageGenerationFinalResult;
import com.flocier.domain.agent.ledger.adapter.repository.rich.imagegeneration.IImageGenerationExecutionRepository;
import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionEntity;
import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionSource;
import java.time.Instant;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

/**
 * 工作台图片执行的专属状态投影生命周期。
 *
 * <p>只维护工作台来源的执行记录；不创建 Agent Run、Tool Invocation 或 Runtime Event。</p>
 */
@Service
@RequiredArgsConstructor
public class ImageWorkbenchExecutionService {

    private final IImageGenerationExecutionRepository executionRepository;

    /** 创建并持久化 running 状态的工作台执行记录。 */
    public ImageGenerationExecutionEntity start(
            ImageWorkbenchGenerationCommand command,
            String executionId,
            String requestId,
            Instant startedAt
    ) {
        List<ImageWorkbenchUpload> references = ImageWorkbenchPolicy.uploads(command.getReferences());
        List<ImageWorkbenchUpload> masks = ImageWorkbenchPolicy.uploads(command.getMasks());
        ImageGenerationExecutionEntity execution = ImageGenerationExecutionEntity.builder()
                .imageGenerationExecutionId(executionId)
                .executionSource(ImageGenerationExecutionSource.WORKBENCH)
                .sessionId(command.getSessionId())
                .requestId(requestId)
                .generationMode(ImageWorkbenchPolicy.resolveMode(command.getMode(), references))
                .requestedSize(ImageWorkbenchPolicy.normalize(command.getSize(), ImageWorkbenchPolicy.SIZE_LIMIT))
                .requestedOutputCount(command.getCount() == null ? 1 : command.getCount())
                .generatedOutputCount(0)
                .referenceArtifactCount(references.size())
                .maskArtifactCount(masks.size())
                .usedFallback(false)
                .status(ImageWorkbenchStatuses.RUNNING)
                .startedAt(startedAt)
                .versionNo(0L)
                .createdAt(startedAt)
                .updatedAt(startedAt)
                .build();
        executionRepository.save(execution);
        return execution;
    }

    /** 把一次生成收敛为 completed / failed 终态，并推进版本号。 */
    public void finish(
            ImageGenerationExecutionEntity execution,
            String status,
            ImageGenerationFinalResult result,
            String errorCode,
            String errorMessage,
            int outputCount
    ) {
        Instant now = Instant.now();
        execution.setStatus(status);
        execution.setPythonExecutionId(result == null ? execution.getPythonExecutionId() : result.getImageExecutionId());
        execution.setGeneratedOutputCount(outputCount);
        execution.setUsedFallback(result != null && Boolean.TRUE.equals(result.getUsedFallback()));
        execution.setFinalSummary(ImageWorkbenchPolicy.limit(
                result == null ? errorMessage : result.getSummary(), ImageWorkbenchPolicy.SUMMARY_LIMIT));
        execution.setErrorCode(errorCode);
        execution.setErrorMessage(ImageWorkbenchPolicy.limit(errorMessage, ImageWorkbenchPolicy.SUMMARY_LIMIT));
        execution.setFinishedAt(now);
        execution.setUpdatedAt(now);
        execution.setVersionNo((execution.getVersionNo() == null ? 0L : execution.getVersionNo()) + 1L);
        executionRepository.update(execution);
    }

    /**
     * 把仍在执行的记录收敛为 cancelled 终态。
     *
     * <p>已登记的输出 Artifact 保持不变，生成数量按取消前已确认的输出计入，作为最保守默认。</p>
     */
    public void cancel(ImageGenerationExecutionEntity execution, int outputCount) {
        finish(execution, ImageWorkbenchStatuses.CANCELLED, null, ImageWorkbenchStatuses.ERROR_CODE_CANCELLED,
                ImageWorkbenchStatuses.CANCELLED_SUMMARY, outputCount);
    }
}
