package com.flocier.domain.agent.image.model;

import com.flocier.domain.agent.runtime.artifact.content.ArtifactDeliveryFile;
import java.util.List;
import lombok.Builder;
import lombok.Value;

/**
 * 工作台直接生成的领域结果。
 *
 * <p>输出文件以 {@link ArtifactDeliveryFile} 表达：它只包含受控文件身份与访问能力，
 * 不包含对象 key、URL 或二进制内容。</p>
 */
@Value
@Builder
public class ImageWorkbenchResult {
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
    List<ArtifactDeliveryFile> artifacts;
}
