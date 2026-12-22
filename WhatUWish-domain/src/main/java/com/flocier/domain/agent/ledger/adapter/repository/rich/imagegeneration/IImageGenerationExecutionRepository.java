package com.flocier.domain.agent.ledger.adapter.repository.rich.imagegeneration;

import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionEntity;
import com.flocier.domain.agent.ledger.model.entity.rich.imagegeneration.ImageGenerationExecutionInputArtifactEntity;
import java.util.List;
import java.util.Optional;

/** 图片生成专属状态投影及其输入 Artifact 关系的持久化边界。 */
public interface IImageGenerationExecutionRepository {
    void save(ImageGenerationExecutionEntity entity);
    void saveInputArtifacts(List<ImageGenerationExecutionInputArtifactEntity> inputs);
    void update(ImageGenerationExecutionEntity entity);
    Optional<ImageGenerationExecutionEntity> findByToolInvocationId(String toolInvocationId);
    Optional<ImageGenerationExecutionEntity> findByImageGenerationExecutionId(String imageGenerationExecutionId);
    List<ImageGenerationExecutionEntity> findPageByExecutionSourceAndSession(String executionSource, String sessionId, int offset, int limit);
    long countByExecutionSourceAndSession(String executionSource, String sessionId);
    List<ImageGenerationExecutionInputArtifactEntity> findInputsByImageGenerationExecutionId(String imageGenerationExecutionId);
}
