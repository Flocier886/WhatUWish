package com.flocier.domain.agent.artifact.view;

import lombok.Builder;
import lombok.Getter;

/** 已有账本/工具事实的受控来源投影，不包含存储定位信息。 */
@Getter
@Builder
public final class ArtifactViewProvenance {
    private final String sourceType;
    private final String sourceName;
    private final String toolInvocationId;
    private final String toolCallId;
    private final Integer stepNo;
    private final String stage;
}
