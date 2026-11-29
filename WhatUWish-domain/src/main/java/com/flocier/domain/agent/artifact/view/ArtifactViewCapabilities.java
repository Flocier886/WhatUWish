package com.flocier.domain.agent.artifact.view;

import lombok.Builder;
import lombok.Getter;

/** 产物当前允许的交付动作；preview 必须与 view.preview 是否存在保持一致。 */
@Getter
@Builder
public final class ArtifactViewCapabilities {
    private final boolean preview;
    private final boolean download;
}
