package com.flocier.domain.agent.image.model;

import com.flocier.domain.agent.runtime.artifact.content.ArtifactDeliveryFile;
import java.time.Instant;
import java.util.List;
import lombok.Builder;
import lombok.Value;

/** 工作台单次创作的领域历史投影，不复用 Agent Run 语义。 */
@Value
@Builder
public class ImageWorkbenchHistoryItem {
    String executionId;
    String status;
    String summary;
    String mode;
    String size;
    Integer requestedCount;
    Integer generatedCount;
    Integer referenceCount;
    Integer maskCount;
    Boolean usedFallback;
    String errorCode;
    String errorMessage;
    Instant startedAt;
    Instant finishedAt;
    List<ArtifactDeliveryFile> artifacts;
}
